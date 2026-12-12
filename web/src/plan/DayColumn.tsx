import { memo, useState } from 'react';
import type { CSSProperties } from 'react';
import { Plus } from 'lucide-react';
import { UNTITLED, faceFrom, formatDuration, ownerKey } from '@shared';
import type { Category, Clock, DayHop, DayRow, DayView, Id, Place, TripEvent } from '@shared';
import { useCanEdit } from '../store/live.ts';
import { useUi } from '../store/ui.ts';
import { SectionHeading } from '../ui/index.ts';
import { AddBox, AddButtons, lastCategory } from './AddBox.tsx';
import { EventRow } from './EventRow.tsx';
import { longDay } from './format.ts';
import { FreeRow, LooseRow, TransportRow } from './TransportRow.tsx';

/**
 * The stretch that leaves an event when it ends. Its transport belongs to the stop it arrives
 * at and is listed there, so it is found on the day's line, not among the event's own rows.
 * Null when events with no place come first (`leaveAt` is null): the stretch leaves after
 * them, not out of the free time after this one.
 */
function hopFrom(view: DayView, eventId: Id): DayHop | null {
  return view.hops.find((h) => h.fromEvent === eventId && h.leaveAt !== null) ?? null;
}

/**
 * One day as an ordered list under its parts. Parts with nothing in them are left out, and
 * appear as drop targets only while something is being dragged.
 */
function DayColumnInner({
  view,
  notes,
  categories,
  places,
  usesParts,
  selectedId,
  clock,
  dragging,
  tz,
  travel,
  openTransport,
}: {
  view: DayView;
  /** The day's own notes; the first lines show at the top of the column. */
  notes: string;
  categories: Category[];
  places: Record<Id, Place>;
  usesParts: boolean;
  selectedId: Id | null;
  clock: Clock;
  dragging: boolean;
  tz: string;
  /** Look up the way between stops without being asked, and show it where nothing is saved. */
  travel: boolean;
  /** The stretch whose transport panel is open, as its owner's key. */
  openTransport: string | null;
}) {
  /** A row that is not an event's own: transport, free time, a warning. */
  const extra = (row: DayRow) => {
    if (row.kind === 'free') return <FreeRow key="free" minutes={row.minutes} hop={hopFrom(view, row.afterId)} date={view.date} tz={tz} auto={travel} />;
    if (row.kind === 'transport') {
      const hop = view.hops[row.hop]!;
      return <TransportRow key={`tr-${row.hop}`} hop={hop} date={view.date} tz={tz} clock={clock} auto={travel} selected={openTransport === ownerKey(hop.owner)} dragging={dragging} />;
    }
    if (row.kind === 'loose') {
      const loose = view.loose[row.loose]!;
      return <LooseRow key={`loose-${row.loose}`} loose={loose} date={view.date} clock={clock} selected={openTransport === ownerKey(loose.owner)} />;
    }
    if (row.kind === 'over') {
      return (
        <div key="over" className="cal-gap" data-warn>
          <span className="tag" data-kind="warning">
            Tight
          </span>
          {formatDuration(row.plannedMin)} planned in {formatDuration(row.gapMin)}
        </div>
      );
    }
    return null;
  };

  /** Where the add box is open (a part's id, or '' for the foot of the day) and the category it adds with. Null for nowhere. */
  const [adding, setAdding] = useState<{ at: string; categoryId: Id | null } | null>(null);
  // On a shared trip that may only be looked at, there is nothing to add.
  const canEdit = useCanEdit();
  const shown = view.sections.filter((s) => s.entries.length > 0 || dragging || (s.part !== null && s.part.id === adding?.at));
  const categoryOf = (ev: TripEvent) => (ev.categoryId ? categories.find((c) => c.id === ev.categoryId) : undefined);
  const placeOf = (ev: TripEvent) => (ev.placeId ? places[ev.placeId] : undefined);

  return (
    <div
      data-drop-column
      role="group"
      aria-label={longDay(view.date)}
      className="flex min-w-0 flex-col gap-3 border-r border-rule px-2 pt-3 pb-6 last:border-r-0"
      style={clock === '12' ? ({ '--cal-time-w': '58px' } as CSSProperties) : undefined}
    >
      {notes.trim() !== '' && (
        <button
          type="button"
          className="tap -mb-1 border-l-2 border-rule-strong py-0.5 pr-1 pl-2 text-left text-[11.5px] leading-[1.4] text-text-2 hover:border-ink hover:text-ink"
          aria-label={canEdit ? 'Day notes. Open to read or edit' : 'Day notes. Open to read'}
          onClick={() => useUi.getState().openPanel({ kind: 'day', date: view.date })}
        >
          <span className="line-clamp-3 whitespace-pre-line">{notes.trim()}</span>
        </button>
      )}

      {shown.map((section) => {
        const partId = section.part?.id ?? null;
        const name = section.part?.name ?? 'Any time';
        const addingHere = canEdit && partId !== null && adding?.at === partId;
        return (
          <section key={partId ?? '_any'} className="group/part flex flex-col gap-1.5" aria-label={usesParts ? name : undefined}>
            {usesParts && (section.entries.length > 0 || addingHere) && (
              <SectionHeading
                className="!my-0 h-6"
                action={
                  partId !== null &&
                  canEdit && (
                    <button
                      type="button"
                      className="tap grid size-6 place-items-center rounded-full border border-transparent text-text-2 opacity-0 group-focus-within/part:opacity-100 group-hover/part:opacity-100 hover:border-rule-strong hover:text-ink focus-visible:opacity-100 pointer-coarse:opacity-100"
                      aria-label={`Add to ${name.toLowerCase()}`}
                      title={`Add to ${name.toLowerCase()}`}
                      onClick={() => setAdding({ at: partId, categoryId: lastCategory(categories) })}
                    >
                      <Plus className="size-3.5" aria-hidden />
                    </button>
                  )
                }
              >
                {name}
              </SectionHeading>
            )}
            <div className="cal-list" data-drop-group data-date={view.date} data-part={partId ?? ''}>
              {section.entries.map((entry, index) => (
                <div key={entry.id} className="cal-list" data-drop-item={entry.id}>
                  {entry.rows.map((row) => {
                    if (row.kind === 'event') {
                      return (
                        <EventRow
                          key={row.event.id}
                          row={row}
                          category={categoryOf(row.event)}
                          place={placeOf(row.event)}
                          mainName={row.main ? faceFrom(row.main, placeOf(row.main) ?? null, categoryOf(row.main) ?? null).title || UNTITLED : null}
                          selected={row.event.id === selectedId}
                          clock={clock}
                          section={section}
                          index={index}
                        />
                      );
                    }
                    return extra(row);
                  })}
                </div>
              ))}
              {section.entries.length === 0 && !addingHere && <div className="drop-empty">{usesParts ? name : 'Drop here'}</div>}
            </div>
            {addingHere && (
              <AddBox
                date={view.date}
                partId={partId}
                label={`Add to ${name.toLowerCase()}`}
                categories={categories}
                categoryId={adding.categoryId}
                onCategory={(categoryId) => setAdding({ at: partId, categoryId })}
                onDone={() => setAdding(null)}
              />
            )}
          </section>
        );
      })}

      {view.count === 0 && !dragging && adding === null && <p className="px-1 text-[13px] text-text-2">Nothing planned yet.</p>}

      {/* The way from one night's stay to the next on a day with no stops, and transport saved on such a day. */}
      {view.tail.length > 0 && <div className="cal-list">{view.tail.map((row) => extra(row))}</div>}

      {!canEdit ? null : adding?.at === '' ? (
        <AddBox
          date={view.date}
          partId={null}
          label="Add to this day"
          categories={categories}
          categoryId={adding.categoryId}
          onCategory={(categoryId) => setAdding({ at: '', categoryId })}
          onDone={() => setAdding(null)}
        />
      ) : (
        <AddButtons categories={categories} label="Add to this day" onPick={(categoryId) => setAdding({ at: '', categoryId })} />
      )}
    </div>
  );
}

export const DayColumn = memo(DayColumnInner);
