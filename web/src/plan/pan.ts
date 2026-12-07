/**
 * Moving the plan sideways between days: with the arrow keys, the arrows in its header, or by
 * dragging it. The days slide, and come to rest on a day.
 *
 * At rest the plan draws only the days of its window, sharing the width. While it slides it
 * also draws the days that come into view (so many `before` and `after` the window), each at
 * the width a day had, and everything marked `.pan` is shifted by two lengths that the
 * scroller carries: `--pan-base`, set by React, which keeps the window where it was when days
 * are drawn before it, and `--pan-x`, written here on every frame without a render. When the
 * slide ends, the window moves and the extra days go, in one commit, so nothing jumps.
 *
 * The markup contract:
 *  - the scroller gets `onPointerDown`, and `data-panning` while `colW` is set;
 *  - a day's cells carry `.pan`; whatever stays put beside them (the timeline's hours) is
 *    drawn over them;
 *  - `[data-drop-day]` is a day's header cell: its width is the width of a day;
 *  - `[data-pan-keep]`, if there is one, is as tall as a row that the days share. Its height
 *    when the slide begins is given to the scroller as `--pan-keep`, for the page to hold that
 *    row to while days that would make it taller are passing through.
 */
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, RefObject } from 'react';
import { flushSync } from 'react-dom';
import { useDrag } from './drag.ts';

/** How long a slide of one day takes, and the most any slide takes, in ms. */
const DAY_MS = 220;
const MOST_MS = 380;
/** A drag is the plan's once it has gone this far, more across than down. */
const START_PX = 8;
/** Past the first or last day the plan follows the pointer this much, to show there is no more. */
const RUBBER = 0.3;
/** A release faster than this (px/ms) moves on a day however short the drag was. */
const FLICK = 0.35;
/** How far ahead of a release its speed is carried, in ms. */
const CARRY_MS = 140;
/** A pointer that has rested this long before the release, in ms, was placed, not thrown. */
const REST_MS = 80;

export interface Pan {
  /** Days drawn before and after the window while it slides. 0 at rest. */
  before: number;
  after: number;
  /** The width of a day while it slides, in px. Null at rest, when the days share the width. */
  colW: number | null;
  /** Slide by so many days: 1 is a day later. */
  step: (by: number) => void;
  /** For the scroller. */
  onPointerDown: (e: ReactPointerEvent<HTMLElement>) => void;
}

interface Buffer {
  before: number;
  after: number;
  colW: number;
}

interface Drag {
  pointerId: number;
  startX: number;
  startY: number;
  /** The shift the plan had when the drag became the plan's, less how far the pointer had gone. */
  base: number;
  started: boolean;
  /** The last few places of the pointer, for its speed at the release. */
  trail: { t: number; x: number }[];
}

interface Engine {
  mode: 'idle' | 'drag' | 'glide';
  /** How far the days are shifted right, in px. */
  offset: number;
  /** Where a glide is going, in days to the right. */
  target: number;
  raf: number;
  buffer: Buffer | null;
  drag: Drag | null;
}

const reducedMotion = (): boolean => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * `first` and `count` are the window (its first day's index, and how many days it has), `total`
 * the days of the trip, `width` the plan's width (a change of it ends a slide). `onSettle` moves
 * the window to start at a day.
 */
export function usePan(scroller: RefObject<HTMLElement | null>, opts: { first: number; count: number; total: number; width: number; onSettle: (first: number) => void }): Pan {
  const [buffer, setBuffer] = useState<Buffer | null>(null);
  const live = useRef(opts);
  live.current = opts;
  const engine = useRef<Engine>({ mode: 'idle', offset: 0, target: 0, raf: 0, buffer: null, drag: null }).current;

  const api = useMemo(() => {
    const write = () => scroller.current?.style.setProperty('--pan-x', `${engine.offset}px`);
    /** How many days there are to slide to, each way. */
    const room = () => {
      const { first, count, total } = live.current;
      return { earlier: first, later: Math.max(0, total - count - first) };
    };

    /** Draws at least so many days each side of the window. False when a day can't be measured. */
    const open = (before: number, after: number): boolean => {
      const now = engine.buffer;
      const colW = now?.colW ?? scroller.current?.querySelector<HTMLElement>('[data-drop-day]')?.getBoundingClientRect().width ?? 0;
      if (colW <= 0) return false;
      const next = { before: Math.max(now?.before ?? 0, before), after: Math.max(now?.after ?? 0, after), colW };
      if (!now) {
        const keep = scroller.current?.querySelector<HTMLElement>('[data-pan-keep]');
        if (keep) scroller.current?.style.setProperty('--pan-keep', `${keep.getBoundingClientRect().height}px`);
      }
      if (!now || next.before !== now.before || next.after !== now.after) {
        engine.buffer = next;
        flushSync(() => setBuffer(next));
      }
      return true;
    };

    const release = () => {
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onCancel, true);
      if (engine.drag?.started) document.documentElement.classList.remove('is-panning');
      engine.drag = null;
    };

    /** The slide is over: the window moves `steps` days earlier, and the extra days go. */
    const settle = (steps: number) => {
      cancelAnimationFrame(engine.raf);
      engine.mode = 'idle';
      engine.buffer = null;
      engine.offset = 0;
      engine.target = 0;
      const { first, onSettle } = live.current;
      flushSync(() => {
        if (steps !== 0) onSettle(first - steps);
        setBuffer(null);
      });
      write();
      if (scroller.current) scroller.current.scrollLeft = 0;
    };

    /** Gives a slide up where it is: the plan changed under it. */
    const abort = () => {
      if (engine.mode === 'idle' && !engine.drag) return;
      cancelAnimationFrame(engine.raf);
      release();
      engine.mode = 'idle';
      engine.buffer = null;
      engine.offset = 0;
      engine.target = 0;
      setBuffer(null);
      write();
    };

    const glide = (steps: number) => {
      cancelAnimationFrame(engine.raf);
      const colW = engine.buffer?.colW ?? 0;
      engine.mode = 'glide';
      engine.target = steps;
      const from = engine.offset;
      const to = steps * colW;
      const far = Math.abs(to - from);
      if (colW <= 0 || far < 0.5 || reducedMotion()) {
        settle(steps);
        return;
      }
      const ms = Math.min(MOST_MS, DAY_MS + 60 * Math.max(0, far / colW - 1));
      const t0 = performance.now();
      const frame = (now: number) => {
        // A frame's clock can read earlier than the moment the slide was asked for: it starts from there, never before.
        const t = Math.max(0, Math.min(1, (now - t0) / ms));
        engine.offset = from + (to - from) * (1 - (1 - t) ** 3);
        write();
        if (t < 1) engine.raf = requestAnimationFrame(frame);
        else settle(steps);
      };
      engine.raf = requestAnimationFrame(frame);
    };

    const step = (by: number) => {
      if (engine.mode === 'drag') return;
      const { earlier, later } = room();
      // A second press while it slides goes a day further.
      const steps = Math.max(-later, Math.min(earlier, (engine.mode === 'glide' ? engine.target : 0) - by));
      if (engine.mode === 'idle' && steps === 0) return;
      if (open(Math.max(0, steps), Math.max(0, -steps))) glide(steps);
      else if (steps !== 0) live.current.onSettle(live.current.first - steps);
    };

    function onMove(e: PointerEvent): void {
      const d = engine.drag;
      if (!d || e.pointerId !== d.pointerId) return;
      const dx = e.clientX - d.startX;
      const dy = e.clientY - d.startY;
      if (!d.started) {
        if (Math.hypot(dx, dy) < START_PX) return;
        const { earlier, later } = room();
        const { count } = live.current;
        // Up or down is the list scrolling, or nothing; it is not the plan's.
        if (Math.abs(dy) > Math.abs(dx) || useDrag.getState().item || !open(Math.min(earlier, count), Math.min(later, count))) {
          release();
          return;
        }
        // Caught while it was sliding: it goes on from where it is.
        cancelAnimationFrame(engine.raf);
        engine.mode = 'drag';
        d.started = true;
        d.base = engine.offset - dx;
        document.documentElement.classList.add('is-panning');
      }
      e.preventDefault();
      const { before, after, colW } = engine.buffer!;
      const lo = -after * colW;
      const hi = before * colW;
      const x = d.base + dx;
      engine.offset = x > hi ? hi + (x - hi) * RUBBER : x < lo ? lo + (x - lo) * RUBBER : x;
      write();
      d.trail.push({ t: e.timeStamp, x: e.clientX });
      // Only the last tenth of a second says how fast it was going.
      while (d.trail.length > 2 && e.timeStamp - d.trail[0]!.t > 100) d.trail.shift();
    }

    /** Lets go, at a time on the pointer's clock (null when the drag was taken away): on to the day the plan is nearest, or was thrown towards. */
    const drop = (at: number | null) => {
      const d = engine.drag;
      if (!d) return;
      const started = d.started;
      const trail = d.trail;
      release();
      if (!started) return;
      // The click that follows the release belongs to the drag, not to whatever is under it.
      const swallow = (e: MouseEvent) => {
        e.stopPropagation();
        e.preventDefault();
      };
      window.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', swallow, true), 0);

      const { before, after, colW } = engine.buffer!;
      const a = trail[0];
      const b = trail[trail.length - 1];
      const thrown = at !== null && a && b && b.t - a.t > 0 && at - b.t < REST_MS;
      const speed = thrown ? (b.x - a.x) / (b.t - a.t) : 0;
      let steps = Math.round((engine.offset + speed * CARRY_MS) / colW);
      if (steps === 0 && Math.abs(speed) > FLICK) steps = Math.sign(speed);
      glide(Math.max(-after, Math.min(before, steps)));
    };
    function onUp(e: PointerEvent): void {
      if (engine.drag && e.pointerId === engine.drag.pointerId) drop(e.timeStamp);
    }
    function onCancel(e: PointerEvent): void {
      if (engine.drag && e.pointerId === engine.drag.pointerId) drop(null);
    }

    const onPointerDown = (e: ReactPointerEvent<HTMLElement>) => {
      if (engine.drag || e.button !== 0 || !e.isPrimary) return;
      const { earlier, later } = room();
      if (earlier + later === 0) return;
      const from = e.target as HTMLElement;
      // What is typed in, and what has a drag of its own, keeps it. A block is dragged by a mouse
      // from anywhere on it, and by a finger only from its handle.
      if (from.closest('input, textarea, select, [contenteditable="true"], [data-drag-handle], [data-no-pan]')) return;
      if (e.pointerType !== 'touch' && from.closest('.cal-block')) return;
      engine.drag = { pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, base: 0, started: false, trail: [] };
      window.addEventListener('pointermove', onMove, true);
      window.addEventListener('pointerup', onUp, true);
      window.addEventListener('pointercancel', onCancel, true);
    };

    return { step, onPointerDown, abort };
  }, [engine, scroller]);

  // The window, the trip or the width changed while it slid, by something else: start over from there.
  const { first, count, total, width } = opts;
  useLayoutEffect(() => {
    api.abort();
  }, [api, first, count, total, width]);
  useLayoutEffect(() => () => api.abort(), [api]);

  return { before: buffer?.before ?? 0, after: buffer?.after ?? 0, colW: buffer?.colW ?? null, step: api.step, onPointerDown: api.onPointerDown };
}
