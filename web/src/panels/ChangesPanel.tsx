import { Check, Download } from 'lucide-react';
import type { DateStr, TripState, UpgradeNote } from '@shared';
import { downloadJson, fileStem } from '../lib/files.ts';
import { longDay } from '../plan/format.ts';
import { showDayOnMap } from '../store/actions.ts';
import { dismissUpgrade, readBeforeUpgrade, useUpgrade } from '../store/trip.ts';
import { Capsule, SectionHeading, SheetFrame, Stamp, TextButton } from '../ui/index.ts';
import { plural } from './settings/derive.ts';

const WHAT: Record<UpgradeNote['what'], string> = {
  transport: 'Now transport',
  stop: 'Now a stop',
  waypoint: 'Stop added',
  kept: 'Left as it was',
  named: 'Called by its place',
};

/** What the changes were about, in one sentence: transport, how blocks are called, or both. */
export function changesHeadline(notes: readonly UpgradeNote[] | undefined): string {
  const named = (notes ?? []).some((n) => n.what === 'named');
  const moved = (notes ?? []).some((n) => n.what !== 'named');
  if (named && moved) return 'Transport and names are kept differently now';
  return named ? 'A block is called by its place now' : 'Transport is kept differently now';
}

/**
 * What changed in a trip that was saved in an older form: its transit events were turned into
 * the transport between stops, and its blocks' titles into the words under their place, when
 * it was opened. Read once, then put away; the trip as it was can be saved as a file first.
 */
export function ChangesPanel({ state, onClose }: { state: TripState; onClose: () => void }) {
  const { trip } = state;
  const notes = useUpgrade((s) => s.notes[trip.id]);
  const hasBefore = useUpgrade((s) => s.beforeId === trip.id);

  const days: { date: DateStr; notes: UpgradeNote[] }[] = [];
  for (const note of notes ?? []) {
    const last = days[days.length - 1];
    if (last && last.date === note.date) last.notes.push(note);
    else days.push({ date: note.date, notes: [note] });
  }
  const count = notes?.length ?? 0;
  const named = (notes ?? []).some((n) => n.what === 'named');
  const moved = (notes ?? []).some((n) => n.what !== 'named');

  const saveBefore = () => {
    const text = readBeforeUpgrade();
    if (text) downloadJson(`${fileStem(trip.name)}-before.json`, text);
  };

  return (
    <SheetFrame
      kind="What changed"
      crumb={trip.name}
      title={changesHeadline(notes)}
      onClose={onClose}
      sub={count > 0 ? <Stamp kind="warning">{plural(count, 'change')}</Stamp> : undefined}
      actions={
        count > 0 ? (
          <>
            <Capsule
              variant="primary"
              icon={<Check aria-hidden />}
              onClick={() => {
                dismissUpgrade(trip.id);
                onClose();
              }}
            >
              Done, put this away
            </Capsule>
            {hasBefore && (
              <Capsule icon={<Download aria-hidden />} onClick={saveBefore}>
                Save the old version
              </Capsule>
            )}
          </>
        ) : undefined
      }
    >
      {(moved || !named) && (
        <p className="text-text-2">
          Getting from one stop to the next used to be an event of its own, in the Transit or Flight category. Now it is a block between the two stops. Where you saved nothing, the fastest way
          is looked up and shown.
        </p>
      )}
      {named && (
        <p className={`text-text-2 ${moved ? 'mt-2' : ''}`}>
          A block used to have a title of its own, which often only repeated its place. Now a block is called by its place, and your own words sit under it. Blocks whose title was just the place
          are not listed here: they read the same as before.
        </p>
      )}

      {count === 0 ? (
        <p className="mt-4 text-text-2">Nothing in this trip had to change.</p>
      ) : (
        <>
          <p className="mt-2 text-text-2">This trip was changed to fit when it was opened. Nothing you typed was dropped: times, costs, bookings and notes moved with each one.</p>
          {days.map((day) => (
            <section key={day.date}>
              <SectionHeading
                className="!mt-5"
                action={
                  <TextButton onClick={() => showDayOnMap(day.date)}>
                    Show this day
                  </TextButton>
                }
              >
                {longDay(day.date)}
              </SectionHeading>
              <ul className="m-0 list-none p-0">
                {day.notes.map((note, i) => (
                  <li key={i} className="border-b border-dashed border-rule py-2 last:border-b-0">
                    <Stamp kind={note.what === 'kept' ? 'tentative' : 'outline'}>{WHAT[note.what]}</Stamp>
                    <p className="mt-1">{note.text}</p>
                  </li>
                ))}
              </ul>
            </section>
          ))}

          {hasBefore && (
            <p className="mt-4 border-t border-rule pt-3 text-[13px] text-text-2">
              The trip as it was before is still kept in this browser. Save it as a file if you want to keep it: it goes when this list is put away.
            </p>
          )}
        </>
      )}
    </SheetFrame>
  );
}
