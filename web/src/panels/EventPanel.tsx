import { useId } from 'react';
import { Copy } from 'lucide-react';
import { isBackup } from '@shared';
import type { TripEvent, TripState } from '@shared';
import { deleteEvent, duplicateEvent } from '../store/actions.ts';
import { useCanEdit } from '../store/live.ts';
import { useUi } from '../store/ui.ts';
import { Capsule, SheetFrame } from '../ui/index.ts';
import { BackupFace, BackupFields, backupsOf } from './event/BackupSection.tsx';
import { BookingFace, BookingRows, CostFace, CostRows, eventEdits, noBooking } from './event/BookingSection.tsx';
import { NotesFace, NotesFields } from './event/NotesSection.tsx';
import { BlockStepper } from './event/Stepper.tsx';
import { SubBlock, SubPair, type Sub } from './event/SubBlock.tsx';
import { TitleBlock } from './event/TitleSection.tsx';
import { WhenFace, WhenFields } from './event/WhenSection.tsx';
import { WhereFace, WhereFields, useStop } from './event/WhereSection.tsx';
import './event/menu.css';

/**
 * The panel for editing one event. Every change applies at once through the store's actions
 * (which keep undo history and save); there is no Save. Renders nothing once the event is gone.
 */
export function EventPanel({ state, id, onClose }: { state: TripState; id: string; onClose: () => void }) {
  const ev = state.events[id];
  if (!ev) return null;
  // Keyed by event, so drafts and focus start fresh for each one.
  return <EventSheet key={id} state={state} ev={ev} onClose={onClose} />;
}

/** The two sub-blocks that share a row: opening one shuts the other, as there is one drawer a row. */
const BESIDE: Record<string, string> = { booking: 'cost', cost: 'booking', backup: 'notes', notes: 'backup' };

/**
 * A title block (the place, then category and words), then the rest as sub-blocks on a sunken
 * body: When and Where the full width, growing down in place; Booking beside Cost and Backup
 * beside Notes as tiles whose fields drop under their row. Which are open is remembered, so
 * the next event opens the same way. On a trip that may only be looked at, what is set is there
 * to read, and nothing else is.
 */
function EventSheet({ state, ev, onClose }: { state: TripState; ev: TripEvent; onClose: () => void }) {
  const uid = useId();
  const canEdit = useCanEdit();
  const clock = useUi((s) => s.clock);
  const openIds = useUi((s) => s.menuOpen);
  const stop = useStop(state, ev);
  const backup = isBackup(state, ev);
  const place = ev.placeId ? state.places[ev.placeId] : undefined;
  const paint = state.trip.categories.find((c) => c.id === ev.categoryId)?.paint;
  const edits = eventEdits(ev);
  const b = ev.booking;

  const isOpen = (id: string) => openIds.includes(id);
  const toggle = (sub: Sub) => {
    const opening = !isOpen(sub.id);
    useUi.getState().setPrefs({ menuOpen: opening ? [...openIds.filter((x) => x !== sub.id && x !== BESIDE[sub.id]), sub.id] : openIds.filter((x) => x !== sub.id) });
    // "+ Cost" is pressed to fill it in: start in its first field.
    if (opening && sub.empty) {
      requestAnimationFrame(() => document.getElementById(`${uid}-${sub.id}`)?.querySelector<HTMLElement>('input, textarea, button, [role="combobox"]')?.focus({ preventScroll: true }));
    }
  };

  const when: Sub = { id: 'when', label: 'When', face: <WhenFace state={state} ev={ev} clock={clock} />, body: <WhenFields state={state} ev={ev} uid={uid} /> };
  const where: Sub = {
    id: 'where',
    label: 'Where',
    empty: !place,
    face: place && <WhereFace place={place} stop={stop} paint={paint} backup={backup} />,
    body: <WhereFields state={state} ev={ev} uid={uid} stop={stop} open={isOpen('where')} />,
  };
  const bookingSub: Sub = {
    id: 'booking',
    label: 'Booking',
    empty: noBooking(b),
    face: <BookingFace booking={b} />,
    body: <BookingRows state={state} booking={b} edits={edits} uid={uid} last />,
  };
  const cost: Sub = {
    id: 'cost',
    label: 'Cost',
    empty: ev.cost === null,
    face: <CostFace cost={ev.cost} />,
    body: <CostRows cost={ev.cost} edits={edits} tripCurrency={state.trip.currency} id={`${uid}-amount`} split />,
  };
  const backupSub: Sub = {
    id: 'backup',
    label: 'Backup',
    empty: !backup && backupsOf(state, ev).length === 0,
    face: <BackupFace state={state} ev={ev} />,
    body: <BackupFields state={state} ev={ev} uid={uid} />,
  };
  const notes: Sub = {
    id: 'notes',
    label: 'Notes',
    empty: ev.notes.trim() === '' && ev.url.trim() === '',
    face: <NotesFace ev={ev} />,
    body: <NotesFields ev={ev} uid={uid} open={isOpen('notes')} />,
  };
  const openOf = (a: Sub, c: Sub) => (isOpen(a.id) ? a.id : isOpen(c.id) ? c.id : null);
  /** A sub-block with nothing set offers to fill it in, so only those who can change the trip see it. */
  const shown = (...subs: Sub[]) => subs.filter((sub) => canEdit || !sub.empty);
  const byId = (id: string) => [bookingSub, cost, backupSub, notes].find((s) => s.id === id)!;

  return (
    <SheetFrame
      kind="Event"
      head={(titleId) => <TitleBlock state={state} ev={ev} titleId={titleId} uid={uid} />}
      flush
      headerExtra={<BlockStepper state={state} ev={ev} />}
      onClose={onClose}
      // Keeps the close button's phone-sized hit area from reaching past the panel's edge.
      className="overflow-hidden"
      actions={
        canEdit && (
          <>
            <Capsule icon={<Copy />} onClick={() => duplicateEvent(ev.id)}>
              Duplicate
            </Capsule>
            <Capsule variant="danger" onClick={() => deleteEvent(ev.id)}>
              Delete
            </Capsule>
          </>
        )
      }
    >
      <div className="menu-body">
        <SubBlock sub={when} open={isOpen('when')} uid={uid} onToggle={() => toggle(when)} />
        {shown(where).map((sub) => (
          <SubBlock key={sub.id} sub={sub} open={isOpen(sub.id)} uid={uid} onToggle={() => toggle(sub)} />
        ))}
        <SubPair subs={shown(bookingSub, cost)} open={openOf(bookingSub, cost)} uid={uid} onToggle={(id) => toggle(byId(id))} />
        <SubPair subs={shown(backupSub, notes)} open={openOf(backupSub, notes)} uid={uid} onToggle={(id) => toggle(byId(id))} />
      </div>
    </SheetFrame>
  );
}
