import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { menuItems, menuKeys } from './Menu.tsx';

/** How far the menu keeps from the window's edges. */
const EDGE = 8;

/**
 * A menu opened at a point, for a right-click: the same dark panel and rows as Menu, with no
 * button of its own. It opens down and to the right of the point, and is moved in from the
 * window's edges (above the point when there is no room under it). The arrow keys move
 * through it, and it closes on Escape, Tab, a press or a turn of the wheel anywhere else,
 * and when the window is resized or left. Closing hands the focus back to `returnTo` unless
 * something else has taken it.
 *
 * Asked for with the keyboard, its first row takes the focus. Opened with the pointer, the
 * menu itself does and no row is marked until a key is pressed, as with a system menu.
 *
 * The host owns whether it shows: it calls `onClose` and the host stops rendering it.
 */
export function ContextMenu({
  at,
  label,
  onClose,
  returnTo = null,
  view = '',
  gap = 0,
  keys = false,
  onKeyDown,
  children,
}: {
  /** The point it opens at, in the window. */
  at: { x: number; y: number };
  /** How far from the point it keeps, so that something marked there stays in sight. */
  gap?: number;
  /** It was asked for with the keyboard: its first row takes the focus at once. */
  keys?: boolean;
  label: string;
  onClose: () => void;
  returnTo?: HTMLElement | null;
  /** Names the list being shown. When it changes (a step into another list, or back), the first row takes the focus again. */
  view?: string;
  /** Keys the host wants before the menu's own (stepping in and out of a list). */
  onKeyDown?: (e: ReactKeyboardEvent) => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const close = useRef(onClose);
  const back = useRef(returnTo);
  /** The keyboard is in use in it: from the start when it was asked for that way, else from the first key pressed. */
  const byKeys = useRef(keys);
  /** The first row that is the point of the list: not its way back or its heading. */
  const firstRow = () => {
    const rows = menuItems(ref.current);
    return rows.find((row) => !row.hasAttribute('data-quiet')) ?? rows[0];
  };
  useEffect(() => {
    close.current = onClose;
    back.current = returnTo;
  });

  // Placed once it can be measured, and again whenever its size changes (another list).
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const place = () => {
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      const left = Math.max(EDGE, Math.min(at.x + gap, window.innerWidth - w - EDGE));
      const fitsBelow = at.y + gap + h + EDGE <= window.innerHeight;
      const top = fitsBelow ? at.y + gap : Math.max(EDGE, Math.min(at.y - gap - h, window.innerHeight - h - EDGE));
      setPos((was) => (was && was.left === left && was.top === top ? was : { left, top }));
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    return () => ro.disconnect();
  }, [at.x, at.y, gap]);

  // The focus comes to the menu when it opens and again when its list changes: to the first
  // row with the keyboard, to the menu itself with the pointer. Once the menu is placed:
  // until then it is hidden, and nothing hidden takes the focus.
  const placed = pos !== null;
  useEffect(() => {
    if (!placed) return;
    (byKeys.current ? firstRow() : ref.current)?.focus({ preventScroll: true });
  }, [view, placed]);

  useEffect(() => {
    const outside = (e: Event) => {
      if (!(e.target instanceof Node) || !ref.current?.contains(e.target)) close.current();
    };
    // Escape closes the menu and nothing behind it: it is heard first, on the way down.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      e.preventDefault();
      close.current();
    };
    const gone = () => close.current();
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('wheel', outside, { capture: true, passive: true });
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', gone);
    window.addEventListener('resize', gone);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('wheel', outside, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', gone);
      window.removeEventListener('resize', gone);
      // However it closed, the keyboard is not left nowhere; what was chosen may have taken the focus itself.
      const to = back.current;
      requestAnimationFrame(() => {
        if (to?.isConnected && (!document.activeElement || document.activeElement === document.body)) to.focus({ preventScroll: true });
      });
    };
  }, []);

  return createPortal(
    <div
      ref={ref}
      role="menu"
      aria-label={label}
      tabIndex={-1}
      className="on-strip menu-panel scroll-thin fade-in fixed z-[100] outline-none max-h-[calc(100dvh-16px)] w-max max-w-[min(20rem,calc(100vw-16px))] min-w-56 overflow-y-auto overscroll-contain"
      style={{ left: pos?.left ?? at.x, top: pos?.top ?? at.y, visibility: pos ? undefined : 'hidden' }}
      onKeyDown={(e) => {
        byKeys.current = true;
        onKeyDown?.(e);
        if (e.defaultPrevented) return;
        // From the menu itself (no row has the focus yet), down goes to the first row and up to the last.
        if (document.activeElement === ref.current && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
          e.preventDefault();
          (e.key === 'ArrowDown' ? firstRow() : menuItems(ref.current).at(-1))?.focus({ preventScroll: true });
          return;
        }
        menuKeys(e, ref.current, () => close.current());
      }}
      // Its own rows have no browser menu worth showing over them.
      onContextMenu={(e) => e.preventDefault()}
    >
      {children}
    </div>,
    document.body,
  );
}
