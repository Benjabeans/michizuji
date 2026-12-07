import { useCallback, useRef } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import { SPLIT_DEFAULT, SPLIT_MAX, SPLIT_MIN, useUi } from '../store/ui.ts';

/** Neither side of the split gets narrower than this, whatever the share says. */
const MIN_PX = 320;

export function clampSplit(share: number, width: number): number {
  const lo = Math.max(SPLIT_MIN, width > 0 ? MIN_PX / width : 0);
  const hi = Math.min(SPLIT_MAX, width > 0 ? 1 - MIN_PX / width : 1);
  return lo > hi ? 0.5 : Math.min(hi, Math.max(lo, share));
}

/**
 * The divider between the plan and the map: drag it, nudge it with the arrow keys, double-click
 * to reset. While dragging, the share is written straight to a CSS variable on the container so
 * the two panes follow the pointer without a React render per frame; it is saved on release.
 */
export function useSplit() {
  const container = useRef<HTMLDivElement>(null);
  const drag = useRef<{ left: number; width: number; share: number } | null>(null);

  const show = (share: number) => container.current?.style.setProperty('--split', String(share));

  const onPointerDown = useCallback((e: PointerEvent<HTMLElement>) => {
    const box = container.current?.getBoundingClientRect();
    if (!box || e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { left: box.left, width: box.width, share: useUi.getState().split };
    container.current!.dataset.dragging = 'true';
  }, []);

  const onPointerMove = useCallback((e: PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d) return;
    d.share = clampSplit((e.clientX - d.left) / d.width, d.width);
    show(d.share);
  }, []);

  const end = useCallback((e: PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    delete container.current!.dataset.dragging;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    useUi.getState().setPrefs({ split: d.share });
  }, []);

  const onKeyDown = useCallback((e: KeyboardEvent<HTMLElement>) => {
    const width = container.current?.getBoundingClientRect().width ?? 0;
    if (!width) return;
    const step = (e.shiftKey ? 64 : 16) / width;
    const now = useUi.getState().split;
    let next: number | null = null;
    if (e.key === 'ArrowLeft') next = now - step;
    else if (e.key === 'ArrowRight') next = now + step;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = 1;
    else if (e.key === 'Enter') next = SPLIT_DEFAULT;
    if (next === null) return;
    e.preventDefault();
    useUi.getState().setPrefs({ split: clampSplit(next, width) });
  }, []);

  const onDoubleClick = useCallback(() => {
    const width = container.current?.getBoundingClientRect().width ?? 0;
    useUi.getState().setPrefs({ split: clampSplit(SPLIT_DEFAULT, width) });
  }, []);

  return { container, handle: { onPointerDown, onPointerMove, onPointerUp: end, onPointerCancel: end, onKeyDown, onDoubleClick } };
}
