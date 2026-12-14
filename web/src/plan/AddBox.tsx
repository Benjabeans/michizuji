import { useId, useMemo, useRef } from 'react';
import { Plus } from 'lucide-react';
import type { Category, DateStr, Id } from '@shared';
import { PlaceFinder, type FinderPick } from '../places/PlaceFinder.tsx';
import { knownPlace, placeFromHit } from '../places/pick.ts';
import { nearOf } from '../places/near.ts';
import { addBlock } from '../store/actions.ts';
import { useTripState } from '../store/trip.ts';
import { useUi } from '../store/ui.ts';
import { parseQuickAdd } from './quickAdd.ts';

/** The category the last block was added with (null for none), for the next box opened without choosing one. */
let last: Id | null | undefined;

export function lastCategory(categories: readonly Category[]): Id | null {
  if (last === null) return null;
  if (last !== undefined && categories.some((c) => c.id === last)) return last;
  return categories[0]?.id ?? null;
}

/**
 * How a block is started: one small capsule per category, and one for none. `pressed` marks
 * the category of the box that is open (undefined when none is).
 */
export function AddButtons({
  categories,
  label,
  pressed,
  onPick,
}: {
  categories: readonly Category[];
  /** Names the group: "Add to this day". */
  label: string;
  pressed?: Id | null;
  onPick: (categoryId: Id | null) => void;
}) {
  const open = pressed !== undefined;
  // Pressing one while typing changes the category without leaving the box.
  const keep = open ? { onPointerDown: (e: { preventDefault(): void }) => e.preventDefault(), onMouseDown: (e: { preventDefault(): void }) => e.preventDefault() } : {};
  return (
    <div className="add-row" role="group" aria-label={label}>
      {categories.map((c) => (
        <button key={c.id} type="button" className="add-cap" aria-label={`Add ${c.name}`} title={c.name} aria-pressed={open ? pressed === c.id : undefined} onClick={() => onPick(c.id)} {...keep}>
          <Plus aria-hidden />
          <i data-color={c.paint} aria-hidden />
          <span>{c.name}</span>
        </button>
      ))}
      <button
        type="button"
        className="add-cap"
        data-plain
        aria-label={categories.length > 0 ? 'Add with no category' : 'Add'}
        aria-pressed={open ? pressed === null : undefined}
        onClick={() => onPick(null)}
        {...keep}
      >
        <Plus aria-hidden />
        {categories.length > 0 ? 'No category' : 'Add'}
      </button>
    </div>
  );
}

/**
 * The box a block is typed into, under the buttons that chose its category. Typing looks among
 * the trip's places and on the map; picking one adds the block there, and the last row adds it
 * with just the words. A time typed first sets the time ("12:00 nishi"). Enter adds and leaves
 * the box ready for the next one, so a list of ideas goes in without opening a panel.
 */
export function AddBox({
  date,
  partId,
  label,
  categories,
  categoryId,
  onCategory,
  onDone,
}: {
  date: DateStr;
  partId: Id | null;
  label: string;
  categories: readonly Category[];
  categoryId: Id | null;
  onCategory: (categoryId: Id | null) => void;
  onDone: () => void;
}) {
  const state = useTripState();
  const id = useId();
  const category = categories.find((c) => c.id === categoryId) ?? null;
  const near = useMemo(() => nearOf(state, date), [state, date]);
  /** Closed with Escape: what is still in the box is dropped, not added as it goes away. */
  const dropped = useRef(false);

  const add = (pick: FinderPick, text: string) => {
    const typed = parseQuickAdd(text);
    const start = typed?.start ?? null;
    // A new event's time is a flexible one until the person says it is fixed (the tickbox in When).
    const base = { date, partId: start === null ? partId : null, start, end: typed?.end ?? null, categoryId: category?.id ?? null, ...(start !== null ? { flexible: true as const } : null) };
    let added: Id;
    if (pick.kind === 'place') added = addBlock({ ...base, placeId: pick.place.id });
    else if (pick.kind === 'hit') {
      // The same spot found again is the place the trip already has.
      const known = knownPlace(state.places, pick.hit);
      added = known ? addBlock({ ...base, placeId: known.id }) : addBlock(base, placeFromHit(pick.hit));
    } else added = addBlock({ ...base, title: typed?.title ?? '' });
    last = category?.id ?? null;
    useUi.getState().select(added, date);
  };

  return (
    <div className="flex flex-col gap-1.5">
      <AddButtons categories={categories} label={label} pressed={categoryId} onPick={onCategory} />
      <PlaceFinder
        id={id}
        label={label}
        places={state.places}
        near={near}
        autoFocus
        stay
        placeholder="A place, or 17:00 Dinner"
        lead={
          <>
            <i data-color={category?.paint} aria-hidden />
            <span>{category?.name ?? 'No category'}</span>
          </>
        }
        queryOf={(text) => parseQuickAdd(text)?.title ?? ''}
        textRow={(text) => {
          const words = parseQuickAdd(text)?.title ?? '';
          return words ? `No place yet, call it "${words}"` : 'No place yet';
        }}
        onPick={add}
        onLeave={(text) => {
          // What was typed is kept as the block's words; an empty box just closes.
          if (text?.trim() && !dropped.current) add({ kind: 'text' }, text);
          onDone();
        }}
        onEscape={() => {
          dropped.current = true;
          onDone();
        }}
      />
    </div>
  );
}
