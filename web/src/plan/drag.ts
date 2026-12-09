/**
 * Dragging events between places in a day, between days, and from the "Not placed yet" tray.
 *
 * Pointer events rather than HTML drag-and-drop, so it works the same with a mouse, a pen and
 * a finger. Nothing renders through React while the pointer moves: the ghost and the drop line
 * are two elements moved directly.
 *
 * The markup contract:
 *  - `[data-drop-group]` with `data-date` and `data-part` ('' for "any time") is a list that
 *    takes drops. Its direct children marked `[data-drop-item="<event id>"]` are its entries.
 *  - `[data-drop-column]` is a day's column: a pointer over it but between lists aims at the
 *    nearest list.
 *  - `[data-drop-day="<date>"]` takes a drop for the whole day (a day header).
 *  - `[data-drop-time]` with `data-date`, `data-from` and `data-to` (the minutes at its top
 *    and bottom) is a day's column on the timeline: a drop there is a drop at a time, the top
 *    edge of what is dragged to the nearest step.
 *  - `[data-drop-untimed]` on a list marks the timeline's "Any time" row. It lists only the
 *    events that have no time, so a drop is placed by its neighbours there, and an event with
 *    a time that is dropped on it loses the time.
 *  - `[data-drag-scroll]` is the scroller to nudge when the pointer nears its top or bottom.
 *  - `[data-drag-handle]` inside a row is the only place a finger can start a drag, so the list
 *    still scrolls by touch. A mouse or pen can start anywhere on the row.
 */
import { create } from 'zustand';
import { formatTime, groupItems } from '@shared';
import type { DateStr, Id, Minutes } from '@shared';
import { moveEvent, moveOffClock, moveToDay, moveToTime, schedulePlace } from '../store/actions.ts';
import { notify } from '../store/notify.ts';
import { useTrip } from '../store/trip.ts';
import { useUi } from '../store/ui.ts';
import { SLOT_MIN, SNAP_MIN, startAt, yOf } from './timeline.ts';

export type DragItem = { kind: 'event'; id: Id } | { kind: 'place'; id: Id };

/** What React needs to know: that a drag is on (to show empty parts as targets) and of what. */
export const useDrag = create<{ item: DragItem | null }>(() => ({ item: null }));

type Target =
  | {
      kind: 'group';
      date: DateStr;
      partId: Id | null;
      index: number;
      /** On the timeline's "Any time" row: the events listed just before and after the drop. Left out elsewhere. */
      untimed?: { after: Id | null; before: Id | null };
    }
  | { kind: 'day'; date: DateStr }
  | { kind: 'time'; date: DateStr; start: Minutes };

const START_PX = 6;
const EDGE_PX = 56;
/** How far inside its top left corner a ghost made for the drag is held. */
const GHOST_HOLD = 14;

interface Session {
  item: DragItem;
  pointerId: number;
  startX: number;
  startY: number;
  x: number;
  y: number;
  source: HTMLElement;
  /** Makes what follows the pointer, where a copy of the source would not say what is being moved. */
  makeGhost: (() => HTMLElement) | null;
  started: boolean;
  ghost: HTMLElement | null;
  line: HTMLElement | null;
  /** Pointer offset inside the row, so the ghost stays under the finger where it was grabbed. */
  dx: number;
  dy: number;
  target: Target | null;
  raf: number;
}

let session: Session | null = null;

function findTarget(s: Session): { target: Target; rect: DOMRect; y: number; label?: string } | null {
  const under = document.elementFromPoint(s.x, s.y);
  const grid = under?.closest<HTMLElement>('[data-drop-time]');
  if (grid?.dataset.date) {
    const rect = grid.getBoundingClientRect();
    const range = { from: Number(grid.dataset.from), to: Number(grid.dataset.to), px: Number(grid.dataset.px) || 1 };
    const start = startAt(s.y - s.dy - rect.top, range, SNAP_MIN);
    return { target: { kind: 'time', date: grid.dataset.date, start }, rect, y: rect.top + yOf(start, range), label: formatTime(start, useUi.getState().clock) };
  }
  let group = under?.closest<HTMLElement>('[data-drop-group]') ?? null;
  if (!group) {
    // Over a heading or the space between lists: aim at the nearest list in that day.
    const column = under?.closest<HTMLElement>('[data-drop-column]');
    let best = Infinity;
    for (const g of column?.querySelectorAll<HTMLElement>('[data-drop-group]') ?? []) {
      const r = g.getBoundingClientRect();
      const d = s.y < r.top ? r.top - s.y : s.y > r.bottom ? s.y - r.bottom : 0;
      if (d < best) {
        best = d;
        group = g;
      }
    }
  }
  if (group?.dataset.date) {
    const movingId = s.item.kind === 'event' ? s.item.id : null;
    const items = [...group.querySelectorAll<HTMLElement>(':scope > [data-drop-item]')].filter(
      (el) => el.dataset.dropItem !== movingId,
    );
    const rects = items.map((el) => el.getBoundingClientRect());
    let index = 0;
    while (index < rects.length && s.y > rects[index]!.top + rects[index]!.height / 2) index++;
    const rect = group.getBoundingClientRect();
    const y =
      rects.length === 0
        ? rect.top + rect.height / 2
        : index === 0
          ? rects[0]!.top - 3
          : index === rects.length
            ? rects[index - 1]!.bottom + 3
            : (rects[index - 1]!.bottom + rects[index]!.top) / 2;
    const untimed = 'dropUntimed' in group.dataset ? { after: items[index - 1]?.dataset.dropItem ?? null, before: items[index]?.dataset.dropItem ?? null } : undefined;
    return { target: { kind: 'group', date: group.dataset.date, partId: group.dataset.part || null, index, untimed }, rect, y };
  }
  const day = under?.closest<HTMLElement>('[data-drop-day]');
  if (day?.dataset.dropDay) {
    const rect = day.getBoundingClientRect();
    return { target: { kind: 'day', date: day.dataset.dropDay }, rect, y: rect.bottom - 1 };
  }
  return null;
}

function place(s: Session): void {
  if (s.ghost) s.ghost.style.transform = `translate(${Math.round(s.x - s.dx)}px, ${Math.round(s.y - s.dy)}px)`;
  const found = findTarget(s);
  s.target = found?.target ?? null;
  if (!s.line) return;
  if (!found) {
    s.line.hidden = true;
    return;
  }
  s.line.hidden = false;
  s.line.style.left = `${Math.round(found.rect.left)}px`;
  s.line.style.width = `${Math.round(found.rect.width)}px`;
  s.line.style.top = `${Math.round(found.y) - 1}px`;
  // Over the timeline the line says the time it stands for.
  const label = s.line.firstElementChild as HTMLElement;
  label.hidden = !found.label;
  if (found.label && label.textContent !== found.label) label.textContent = found.label;
}

/** True while something is pressed to be dragged, or being dragged. */
export function isDragging(): boolean {
  return session !== null;
}

/** Where what stays pinned at the top of the plan's scroller ends (`[data-pinned]`), in px down the window. */
export function pinnedBottom(scroller: HTMLElement): number {
  let bottom = scroller.getBoundingClientRect().top;
  for (const el of scroller.querySelectorAll<HTMLElement>('[data-pinned]')) bottom = Math.max(bottom, el.getBoundingClientRect().bottom);
  return bottom;
}

/**
 * Scrolls the list a little when a pointer that is dragging something rests near its top or
 * bottom. For every frame of the drag. True when the list moved, so what is under the pointer
 * has changed.
 *
 * The top is two places: the top of the scroller itself, and just under what stays pinned
 * there (`[data-pinned]`: the day headings, and on the timeline the "Any time" row), which is
 * where the plan's own top edge is seen to be. Over the pinned rows in between nothing
 * scrolls, so a block can be dropped on them with the plan held still.
 */
export function edgeScroll(x: number, y: number): boolean {
  const scroller = document.querySelector<HTMLElement>('[data-drag-scroll]');
  if (!scroller) return false;
  const box = scroller.getBoundingClientRect();
  const inside = x >= box.left && x <= box.right;
  const pinned = pinnedBottom(scroller);
  const up = Math.max(box.top + EDGE_PX - y, y >= pinned ? pinned + EDGE_PX - y : 0);
  const down = y - (box.bottom - EDGE_PX);
  const step = inside && up > 0 ? -Math.min(18, up / 3) : inside && down > 0 ? Math.min(18, down / 3) : 0;
  if (step === 0) return false;
  const before = scroller.scrollTop;
  scroller.scrollTop += step;
  return scroller.scrollTop !== before;
}

/** While the pointer rests near the top or bottom of the list, keep scrolling and re-aim. */
function tick(): void {
  const s = session;
  if (!s?.started) return;
  if (edgeScroll(s.x, s.y)) place(s);
  s.raf = requestAnimationFrame(tick);
}

function begin(s: Session): void {
  s.started = true;
  const box = s.source.getBoundingClientRect();
  const made = s.makeGhost?.() ?? null;
  const ghost = made ?? (s.source.cloneNode(true) as HTMLElement);
  ghost.removeAttribute('id');
  ghost.classList.add('drag-ghost');
  if (made) {
    // As big as it makes itself, and held just inside its top left corner.
    s.dx = GHOST_HOLD;
    s.dy = GHOST_HOLD;
  } else {
    s.dx = s.startX - box.left;
    s.dy = s.startY - box.top;
    ghost.style.width = `${box.width}px`;
    ghost.style.height = `${box.height}px`;
  }
  ghost.setAttribute('aria-hidden', 'true');
  // The clone must not answer for the original: no ids, no tab stops, no drop markers.
  for (const el of ghost.querySelectorAll('[id]')) el.removeAttribute('id');
  for (const el of ghost.querySelectorAll<HTMLElement>('button, a, input, [tabindex]')) el.tabIndex = -1;
  delete ghost.dataset.dropItem;
  document.body.append(ghost);
  s.ghost = ghost;

  const line = document.createElement('div');
  line.className = 'drop-line';
  line.hidden = true;
  const label = document.createElement('span');
  label.className = 'drop-time';
  label.hidden = true;
  line.append(label);
  document.body.append(line);
  s.line = line;

  document.documentElement.classList.add('is-dragging');
  s.source.dataset.dragSource = 'true';
  const top = s.source.getBoundingClientRect().top;
  useDrag.setState({ item: s.item });
  // React now shows the empty parts as targets, which pushes rows down. On the next frame,
  // scroll by as much as the grabbed row moved so it stays under the pointer, then aim.
  s.raf = requestAnimationFrame(() => {
    if (session !== s) return;
    const moved = s.source.getBoundingClientRect().top - top;
    const scroller = s.source.closest<HTMLElement>('[data-drag-scroll]');
    if (scroller && moved !== 0) scroller.scrollTop += moved;
    place(s);
    tick();
  });
}

function end(drop: boolean): void {
  const s = session;
  if (!s) return;
  session = null;
  window.removeEventListener('pointermove', onMove, true);
  window.removeEventListener('pointerup', onUp, true);
  window.removeEventListener('pointercancel', onCancel, true);
  window.removeEventListener('keydown', onKey, true);
  cancelAnimationFrame(s.raf);
  if (!s.started) return;
  s.ghost?.remove();
  s.line?.remove();
  delete s.source.dataset.dragSource;
  document.documentElement.classList.remove('is-dragging');
  useDrag.setState({ item: null });
  // The click that follows the release belongs to the drag, not to whatever is under it.
  const swallow = (e: MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
  };
  window.addEventListener('click', swallow, { capture: true, once: true });
  setTimeout(() => window.removeEventListener('click', swallow, true), 0);
  if (drop && s.target) commit(s.item, s.target);
}

/**
 * A drop on the timeline's "Any time" row, as a place among all the day's events with no part
 * of the day (the row lists only those of them with no time): after the one above it there,
 * else before the one below, else last.
 */
function untimedIndex(target: Extract<Target, { kind: 'group' }>, movingId: Id | null): number {
  const state = useTrip.getState().state;
  if (!state || !target.untimed) return target.index;
  const others = groupItems(state, target.date, null)
    .map((it) => it.event.id)
    .filter((id) => id !== movingId);
  const after = target.untimed.after ? others.indexOf(target.untimed.after) : -1;
  if (after >= 0) return after + 1;
  const before = target.untimed.before ? others.indexOf(target.untimed.before) : -1;
  return before >= 0 ? before : others.length;
}

function commit(item: DragItem, target: Target): void {
  const ui = useUi.getState();
  if (item.kind === 'place') {
    if (target.kind === 'time') schedulePlace(item.id, { date: target.date, partId: null, start: target.start, estMin: SLOT_MIN });
    else schedulePlace(item.id, target.kind === 'group' ? { ...target, index: untimedIndex(target, null) } : { date: target.date, partId: null });
    ui.setDay(target.date);
    return;
  }
  if (target.kind === 'day') {
    moveToDay(item.id, target.date);
    return;
  }
  if (target.kind === 'time') {
    if (moveToTime(item.id, target)) ui.select(item.id, target.date);
    return;
  }
  if (target.untimed) {
    const to = { date: target.date, partId: null, index: untimedIndex(target, item.id) };
    // An event with a time comes off the clock here; anything else is moved as in the list.
    const timed = useTrip.getState().state?.events[item.id]?.start != null;
    if (timed ? moveOffClock(item.id, to) : moveEvent(item.id, to) === 'moved') ui.select(item.id, target.date);
    return;
  }
  const result = moveEvent(item.id, target);
  if (result === 'kept-part') {
    const ev = useTrip.getState().state?.events[item.id];
    const at = ev?.start != null ? formatTime(ev.start, ui.clock) : '';
    notify({ text: `That event is fixed at ${at}. Change its time, or make it flexible, to move it to another part of the day.` });
  } else if (result !== 'none') {
    ui.select(item.id, target.date);
  }
}

function onMove(e: PointerEvent): void {
  const s = session;
  if (!s || e.pointerId !== s.pointerId) return;
  s.x = e.clientX;
  s.y = e.clientY;
  if (!s.started) {
    if (Math.hypot(s.x - s.startX, s.y - s.startY) < START_PX) return;
    begin(s);
  }
  e.preventDefault();
  place(s);
}

function onUp(e: PointerEvent): void {
  if (session && e.pointerId === session.pointerId) end(true);
}

function onCancel(e: PointerEvent): void {
  if (session && e.pointerId === session.pointerId) end(false);
}

function onKey(e: KeyboardEvent): void {
  if (e.key !== 'Escape' || !session?.started) return;
  e.preventDefault();
  e.stopPropagation();
  end(false);
}

/** A pointer going down, as React gives it or as the browser does. */
type Press = Pick<PointerEvent, 'button' | 'isPrimary' | 'pointerType' | 'pointerId' | 'clientX' | 'clientY'> & { target: EventTarget | null; currentTarget: EventTarget | null };

/** Where a drag starts, when that is not simply the element the press was listened for on. */
export interface DragFrom {
  /** The thing being dragged: it is dimmed while the drag lasts. */
  source?: HTMLElement;
  /** Makes what follows the pointer, in place of a copy of the source. */
  ghost?: () => HTMLElement;
}

/**
 * What follows the pointer while a place is carried from somewhere it has no chip to copy (its
 * pin on the map): the chip it has in the tray, which is what it is in the plan until it lands.
 */
export function placeChip(name: string): HTMLElement {
  const chip = document.createElement('div');
  chip.className = 'tray-chip';
  chip.textContent = name || 'Place';
  return chip;
}

/**
 * Put on a row's `onPointerDown`. The drag only starts once the pointer has moved a little,
 * so a plain click still selects. True when the press was taken as the possible start of one.
 */
export function dragStart(e: Press, item: DragItem, start: DragFrom = {}): boolean {
  if (session || e.button !== 0 || !e.isPrimary) return false;
  const source = start.source ?? (e.currentTarget as HTMLElement);
  const from = e.target as HTMLElement;
  const onHandle = !!from.closest('[data-drag-handle]');
  if (e.pointerType === 'touch' && !onHandle) return false;
  // Controls inside the row keep working as controls.
  if (!onHandle && from.closest('button, a, input, select, textarea, [contenteditable="true"]') !== null) {
    const control = from.closest('button, a, input, select, textarea, [contenteditable="true"]');
    if (control !== source) return false;
  }
  session = {
    item,
    pointerId: e.pointerId,
    startX: e.clientX,
    startY: e.clientY,
    x: e.clientX,
    y: e.clientY,
    source,
    makeGhost: start.ghost ?? null,
    started: false,
    ghost: null,
    line: null,
    dx: 0,
    dy: 0,
    target: null,
    raf: 0,
  };
  window.addEventListener('pointermove', onMove, true);
  window.addEventListener('pointerup', onUp, true);
  window.addEventListener('pointercancel', onCancel, true);
  window.addEventListener('keydown', onKey, true);
  return true;
}
