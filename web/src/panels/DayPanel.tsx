import { useId } from 'react';
import { MapPin, Plus } from 'lucide-react';
import { buildDay, daysBetween, transportOf } from '@shared';
import type { DateStr, TripState } from '@shared';
import { longDay } from '../plan/format.ts';
import { addStay, patchDay, showDayOnMap } from '../store/actions.ts';
import { useCanEdit } from '../store/live.ts';
import { useUi } from '../store/ui.ts';
import { AttrRow, Capsule, Field, Readout, SectionHeading, SheetFrame, TextButton } from '../ui/index.ts';
import { ReadNotes } from './event/bits.tsx';
import { bookingsToMake, plural, staysOnNight } from './settings/derive.ts';
import { Notes } from './settings/fields.tsx';

/** One day: its label and notes, what is planned, and the stay for its night. On a trip that may only be looked at, to read. */
export function DayPanel({ state, date, onClose }: { state: TripState; date: DateStr; onClose?: () => void }) {
  const { startDate, endDate } = state.trip;
  if (date < startDate || date > endDate) return null;
  return <DaySheet key={date} state={state} date={date} onClose={onClose} />;
}

function DaySheet({ state, date, onClose }: { state: TripState; date: DateStr; onClose?: () => void }) {
  const labelId = useId();
  const notesId = useId();
  const canEdit = useCanEdit();
  const { trip } = state;
  const day = state.days[date];
  const view = buildDay(state, date);
  const stops = view.stops.filter((s) => s.n !== null).length;
  const toBook = bookingsToMake(state, date);
  const stays = staysOnNight(state, date);
  const n = daysBetween(trip.startDate, date) + 1;
  const total = daysBetween(trip.startDate, trip.endDate) + 1;

  return (
    <SheetFrame
      className="overflow-x-clip"
      kind="Day"
      crumb={`${trip.name} / Day ${n} of ${total}`}
      title={longDay(date)}
      onClose={onClose}
      actions={
        <Capsule icon={<MapPin />} onClick={() => showDayOnMap(date)}>
          Show on map
        </Capsule>
      }
    >
      <div className="flex flex-wrap gap-x-8 gap-y-3 border-b border-rule pb-3">
        <Readout label="Events" value={view.count} srText={`${plural(view.count, 'event')} planned`} />
        <Readout label="Stops on the map" value={stops} srText={`${plural(stops, 'stop')} on the map`} />
        <Readout label="To book" value={toBook} srText={`${plural(toBook, 'booking')} still to make`} />
      </div>

      <SectionHeading>Day</SectionHeading>
      {canEdit ? (
        <>
          <AttrRow label="Route or city" labelFor={labelId}>
            <Field id={labelId} value={day?.label ?? ''} onChange={(e) => patchDay(date, { label: e.target.value }, 'label')} className="w-56" />
          </AttrRow>
          <label htmlFor={notesId} className="mt-2 mb-1.5 block text-text-2">
            Notes
          </label>
          <Notes id={notesId} value={day?.notes ?? ''} onValue={(notes) => patchDay(date, { notes }, 'notes')} />
        </>
      ) : (
        <>
          <AttrRow label="Route or city" last={!day?.notes.trim()}>
            {day?.label.trim() ? <span className="[overflow-wrap:anywhere]">{day.label}</span> : <span className="text-text-2">None</span>}
          </AttrRow>
          {day?.notes.trim() ? <ReadNotes text={day.notes} /> : <p className="mt-2 text-text-2">No notes for this day.</p>}
        </>
      )}

      <SectionHeading>Stay for the night</SectionHeading>
      {stays.length > 0 ? (
        stays.map((stay, i) => {
          const night = daysBetween(stay.checkIn, date) + 1;
          return (
            <AttrRow key={stay.id} label={`Night ${night} of ${stay.nights}`} last={i === stays.length - 1}>
              <TextButton className="text-left" onClick={() => useUi.getState().openPanel({ kind: 'stay', id: stay.id })}>
                {stay.name || 'Untitled stay'}
              </TextButton>
            </AttrRow>
          );
        })
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-text-2">No stay for this night.</p>
          {canEdit && (
            <Capsule icon={<Plus />} onClick={() => addStay(date)}>
              Add a stay
            </Capsule>
          )}
        </div>
      )}
      {stays.length > 1 && <p className="mt-1 text-[11.5px] text-warn">{stays.length} stays share this night.</p>}

      {(view.ends.arrive || view.ends.leave) && (
        <>
          <SectionHeading>Arriving and leaving</SectionHeading>
          {([view.ends.arrive, view.ends.leave] as const).map((end, i) => {
            if (!end) return null;
            const saved = transportOf(state, end.owner);
            return (
              <AttrRow key={i} label={i === 0 ? `Arriving at ${end.name}` : `Leaving ${end.name}`} last={i === 1 || !view.ends.leave}>
                {saved || canEdit ? (
                  <TextButton className="text-left" onClick={() => useUi.getState().openPanel({ kind: 'transport', owner: end.owner })}>
                    {saved ? saved.title || 'Transport' : i === 0 ? 'Add how you get there' : 'Add how you leave'}
                  </TextButton>
                ) : (
                  <span className="text-text-2">Nothing saved</span>
                )}
              </AttrRow>
            );
          })}
        </>
      )}
    </SheetFrame>
  );
}
