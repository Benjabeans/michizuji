import { useId } from 'react';
import { datesInRange, faceOf, formatTime } from '@shared';
import type { TripEvent } from '@shared';
import type { Place, TripState } from '@shared';
import { dateSpan, longDay } from '../../plan/format.ts';
import { schedulePlace } from '../../store/actions.ts';
import { useCanEdit } from '../../store/live.ts';
import { useUi } from '../../store/ui.ts';
import { AttrRow, Select, TextButton } from '../../ui/index.ts';
import { checkOutOf, placeUses } from './derive.ts';

/** What tells one use of the place from another: the block's own words, else its category. Its title is the place. */
function useName(state: TripState, ev: TripEvent): string {
  const face = faceOf(state, ev);
  return (face.by === 'place' ? face.wordsUnder || face.categoryUnder?.name : face.title) || 'Event';
}

/** The events and stays that use a place, or, for a candidate, a way to plan it on a day (for those who can change the trip). */
export function PlaceUses({ state, place }: { state: TripState; place: Place }) {
  const canEdit = useCanEdit();
  const dayId = useId();
  const clock = useUi((s) => s.clock);
  const open = useUi((s) => s.openPanel);
  const { events, stays } = placeUses(state, place.id);

  if (events.length === 0 && stays.length === 0) {
    if (!canEdit) return <p className="text-text-2">Not planned yet.</p>;
    return (
      <>
        <p className="text-text-2">Not planned yet.</p>
        <AttrRow label="Plan it on" labelFor={dayId} last>
          <Select id={dayId} value="" onChange={(e) => schedulePlace(place.id, { date: e.target.value, partId: null })}>
            <option value="" disabled>
              Choose a day
            </option>
            {datesInRange(state.trip.startDate, state.trip.endDate).map((d) => (
              <option key={d} value={d}>
                {longDay(d)}
              </option>
            ))}
          </Select>
        </AttrRow>
      </>
    );
  }

  const rows = events.length + stays.length;
  return (
    <ul>
      {events.map((ev, i) => (
        <li key={ev.id}>
          <AttrRow label={ev.start !== null ? `${longDay(ev.date)} at ${formatTime(ev.start, clock)}` : longDay(ev.date)} last={i === rows - 1}>
            <TextButton className="text-left" onClick={() => open({ kind: 'event', id: ev.id })}>
              {useName(state, ev)}
            </TextButton>
          </AttrRow>
        </li>
      ))}
      {stays.map((stay, i) => (
        <li key={stay.id}>
          <AttrRow label={`Stay, ${dateSpan(stay.checkIn, checkOutOf(stay))}`} last={events.length + i === rows - 1}>
            <TextButton className="text-left" onClick={() => open({ kind: 'stay', id: stay.id })}>
              {stay.name || 'Untitled stay'}
            </TextButton>
          </AttrRow>
        </li>
      ))}
    </ul>
  );
}
