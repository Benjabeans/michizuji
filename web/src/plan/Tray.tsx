import { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, MapPinOff, Plus } from 'lucide-react';
import { candidatePlaces } from '@shared';
import type { TripState } from '@shared';
import { addPlace } from '../store/actions.ts';
import { useCanEdit } from '../store/live.ts';
import { SectionHeading } from '../ui/index.ts';
import { useUi } from '../store/ui.ts';
import { dragStart } from './drag.ts';

/**
 * Places the trip knows about that have no event yet. Drag one onto a day to plan it; click it
 * to see or fix it. One row by default, since there can be dozens. On a shared trip that may
 * only be looked at, a place is clicked to read about it, and nothing is dragged or added.
 */
export function Tray({ state }: { state: TripState }) {
  const places = useMemo(() => candidatePlaces(state), [state]);
  const [open, setOpen] = useState(false);
  const openPanel = useUi((s) => s.openPanel);
  const canEdit = useCanEdit();

  const addNew = () => {
    const id = addPlace({ name: 'New place' });
    openPanel({ kind: 'place', id });
  };

  return (
    <div className="no-print flex shrink-0 items-start gap-3 border-t border-rule-strong bg-sunken px-3 py-2">
      <SectionHeading as="h2" className="!my-0 h-7 shrink-0 whitespace-nowrap">
        Not placed yet
        <span className="font-sans font-normal text-text-2">{places.length}</span>
      </SectionHeading>
      <div
        className={`flex min-w-0 flex-1 gap-1.5 ${open ? 'scroll-thin max-h-[30vh] flex-wrap overflow-y-auto' : 'h-7 flex-wrap overflow-hidden'}`}
      >
        {places.length === 0 && (
          <span className="flex h-7 items-center text-[13px] text-text-2">
            {canEdit ? 'Places you add without a day wait here.' : 'Places with no day yet show here.'}
          </span>
        )}
        {places.map((p) => (
          <button
            key={p.id}
            type="button"
            className="tray-chip"
            data-unpinned={p.lat === null || undefined}
            title={p.lat === null ? `${p.name} (not on the map yet)` : p.name}
            onPointerDown={canEdit ? (e) => dragStart(e, { kind: 'place', id: p.id }) : undefined}
            onClick={() => openPanel({ kind: 'place', id: p.id })}
          >
            {p.lat === null && <MapPinOff className="size-3 text-text-2" aria-hidden />}
            {p.name}
            {p.lat === null && <span className="sr-only">(not on the map yet)</span>}
          </button>
        ))}
      </div>
      <div className="flex h-7 shrink-0 items-center gap-1">
        {places.length > 3 && (
          <button
            type="button"
            className="tap grid size-7 place-items-center rounded-full border border-rule-strong text-ink hover:border-ink"
            aria-expanded={open}
            aria-label={open ? 'Show one row of places' : 'Show all places'}
            title={open ? 'Show one row' : 'Show all'}
            onClick={() => setOpen(!open)}
          >
            {open ? <ChevronDown className="size-3.5" aria-hidden /> : <ChevronUp className="size-3.5" aria-hidden />}
          </button>
        )}
        {canEdit && (
          <button
            type="button"
            className="tap grid size-7 place-items-center rounded-full border border-rule-strong text-ink hover:border-ink"
            aria-label="Add a place"
            title="Add a place"
            onClick={addNew}
          >
            <Plus className="size-3.5" aria-hidden />
          </button>
        )}
      </div>
    </div>
  );
}
