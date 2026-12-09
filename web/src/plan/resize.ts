/**
 * Dragging the top or the foot of a block on the timeline, to change when it starts, when it
 * ends, or how long it takes (docs/plan.md §8, "The timeline"). What each edge changes is
 * `dragEdge` in timeline.ts; this is the pointer.
 *
 * While an edge is dragged the trip is not touched. `useResize` holds the times the block would
 * have, and the day's column draws its block from them, so the block and the words in it follow
 * the pointer. The release saves them as one step; Escape gives them up.
 *
 * The markup contract: the handle is inside a `[data-drop-time]` column (a day of the grid,
 * with `data-from` and `data-to`), and that is inside the `[data-drag-scroll]` scroller.
 */
import { create } from 'zustand';
import { formatDuration, formatTime } from '@shared';
import type { DateStr, Id } from '@shared';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { setTimes } from '../store/actions.ts';
import { useTrip } from '../store/trip.ts';
import { useUi } from '../store/ui.ts';
import { edgeScroll } from './drag.ts';
import { aboutLength } from './format.ts';
import { boxOf, dragEdge } from './timeline.ts';
import type { Edge, GridRange, Times } from './timeline.ts';

/** A block whose edge is being dragged, as it would be if the pointer were let go now. */
export interface Resizing {
  id: Id;
  date: DateStr;
  edge: Edge;
  times: Times;
  /** The box it is drawn in, in px from the top of the grid. */
  top: number;
  height: number;
  /** What the edge now says: a time, and how long that makes it. */
  label: string;
}

export const useResize = create<{ item: Resizing | null }>(() => ({ item: null }));

/** The pointer has to go this far before the edge follows it, so a press on an edge changes nothing. */
const START_PX = 3;

interface Session {
  id: Id;
  date: DateStr;
  edge: Edge;
  pointerId: number;
  /** The block's times when the drag began. */
  was: Times;
  column: HTMLElement;
  range: GridRange;
  /** Where the block's box began, in px from the top of the grid. */
  top: number;
  /** From the edge to the pointer when it went down, so the edge does not jump to the pointer. */
  grab: number;
  startY: number;
  x: number;
  y: number;
  started: boolean;
  patch: Partial<Times> | null;
  raf: number;
}

let session: Session | null = null;

/** True while an edge is pressed to be dragged, or being dragged. */
export function isResizing(): boolean {
  return session !== null;
}

function labelOf(times: Times, edge: Edge): string {
  const clock = useUi.getState().clock;
  if (times.start === null) return aboutLength(times.estMin ?? 0);
  if (edge === 'start') return formatTime(times.start, clock);
  if (times.end !== null) return `${formatTime(times.end, clock)}, ${formatDuration(times.end - times.start)}`;
  return aboutLength(times.estMin ?? 0);
}

/** Works out what the edge under the pointer changes, and shows it. */
function aim(s: Session): void {
  const rect = s.column.getBoundingClientRect();
  const minute = s.range.from + (s.y - s.grab - rect.top) / s.range.px;
  s.patch = dragEdge(s.was, s.edge, minute, s.range, s.range.from + s.top / s.range.px);
  const times = { ...s.was, ...s.patch };
  const box = boxOf(times, s.range, s.top);
  const label = labelOf(times, s.edge);
  const now = useResize.getState().item;
  if (now && now.top === box.top && now.height === box.height && now.label === label) return;
  useResize.setState({ item: { id: s.id, date: s.date, edge: s.edge, times, ...box, label } });
}

function tick(): void {
  const s = session;
  if (!s?.started) return;
  if (edgeScroll(s.x, s.y)) aim(s);
  s.raf = requestAnimationFrame(tick);
}

function end(save: boolean): void {
  const s = session;
  if (!s) return;
  session = null;
  window.removeEventListener('pointermove', onMove, true);
  window.removeEventListener('pointerup', onUp, true);
  window.removeEventListener('pointercancel', onCancel, true);
  window.removeEventListener('keydown', onKey, true);
  cancelAnimationFrame(s.raf);
  if (!s.started) return;
  document.documentElement.classList.remove('is-resizing');
  // The click that follows the release belongs to the drag, not to whatever is under it.
  const swallow = (e: MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
  };
  window.addEventListener('click', swallow, { capture: true, once: true });
  setTimeout(() => window.removeEventListener('click', swallow, true), 0);
  // Saved before the copy goes, so the block is never drawn at its old times in between.
  if (save && s.patch) setTimes(s.id, s.patch);
  useResize.setState({ item: null });
}

function onMove(e: PointerEvent): void {
  const s = session;
  if (!s || e.pointerId !== s.pointerId) return;
  s.x = e.clientX;
  s.y = e.clientY;
  if (!s.started) {
    if (Math.abs(s.y - s.startY) < START_PX) return;
    s.started = true;
    document.documentElement.classList.add('is-resizing');
    s.raf = requestAnimationFrame(tick);
  }
  e.preventDefault();
  aim(s);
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

/**
 * Put on an edge handle's `onPointerDown`. `top` and `height` are the block's box on the grid,
 * in px. The press is the handle's alone: it does not select the block, start moving it, or
 * slide the plan.
 */
export function resizeStart(e: ReactPointerEvent<HTMLElement>, block: { id: Id; date: DateStr; edge: Edge; top: number; height: number }): void {
  if (session || e.button !== 0 || !e.isPrimary) return;
  const column = e.currentTarget.closest<HTMLElement>('[data-drop-time]');
  const ev = useTrip.getState().state?.events[block.id];
  if (!column || !ev) return;
  e.preventDefault();
  e.stopPropagation();
  const edgeY = column.getBoundingClientRect().top + block.top + (block.edge === 'end' ? block.height : 0);
  session = {
    id: block.id,
    date: block.date,
    edge: block.edge,
    pointerId: e.pointerId,
    was: { start: ev.start, end: ev.end, estMin: ev.estMin },
    column,
    range: { from: Number(column.dataset.from), to: Number(column.dataset.to), px: Number(column.dataset.px) || 1 },
    top: block.top,
    grab: e.clientY - edgeY,
    startY: e.clientY,
    x: e.clientX,
    y: e.clientY,
    started: false,
    patch: null,
    raf: 0,
  };
  window.addEventListener('pointermove', onMove, true);
  window.addEventListener('pointerup', onUp, true);
  window.addEventListener('pointercancel', onCancel, true);
  window.addEventListener('keydown', onKey, true);
}
