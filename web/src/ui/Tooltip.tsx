import { Fragment, cloneElement, isValidElement, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { reducedMotion } from './ExitGhost.tsx';

const EDGE = 8;
const GAP = 6;

/**
 * A floating tip (--strip panel, white 12px, no arrow): fixed and portalled to the body, so no
 * scrolling list or panel clips it. Centred on a point across `anchor` (`at`, 0 to 1), 6px below
 * it, or above when there's no room below; slid sideways to stay 8px inside the window. Follows
 * the anchor when the page scrolls. Hidden from assistive tech: say the same thing in text.
 */
export function FloatTip({
  anchor,
  at = 0.5,
  leaving = false,
  children,
}: {
  anchor: RefObject<HTMLElement | null>;
  at?: number;
  /** Fading out: the exit mirrors the 120ms fade in. */
  leaving?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  const place = () => {
    const el = ref.current;
    const box = anchor.current?.getBoundingClientRect();
    if (!el || !box) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    const left = Math.round(Math.min(Math.max(EDGE, box.left + at * box.width - w / 2), vw - EDGE - w));
    const below = box.bottom + GAP;
    const top = Math.round(below + h <= vh - EDGE ? below : Math.max(EDGE, box.top - GAP - h));
    setPos((p) => (p && p.left === left && p.top === top ? p : { left, top }));
  };

  // Every render: the content (and so the size) can change.
  useLayoutEffect(place);
  useEffect(() => {
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  });

  return createPortal(
    <span
      ref={ref}
      aria-hidden
      className={`on-strip ${leaving ? 'fade-out' : 'fade-in'} pointer-events-none fixed z-[100] block w-max max-w-72 border border-strip-edge px-2.5 py-1.5 text-left text-[12px] leading-snug font-normal tracking-normal normal-case shadow-[var(--float-shadow)]`}
      style={pos ?? { left: 0, top: 0, visibility: 'hidden' }}
    >
      {children}
    </span>,
    document.body,
  );
}

/**
 * Hover and focus tooltip: shows `content` in a FloatTip under its children. Screen readers get
 * the same text as a description, on what they stop at: the one element inside (a button), or
 * the wrapper when `focusable` makes that the tab stop, for content that isn't focusable itself
 * (a readout); leave it off around a button.
 */
export function Tooltip({
  content,
  children,
  focusable = false,
  className = '',
}: {
  content: ReactNode;
  children: ReactNode;
  focusable?: boolean;
  className?: string;
}) {
  const id = useId();
  const anchor = useRef<HTMLSpanElement>(null);
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const shown = hover || focus;
  // Hiding fades the tip out over 120ms, as it faded in.
  const [wasShown, setWasShown] = useState(shown);
  const [leaving, setLeaving] = useState(false);
  if (wasShown !== shown) {
    setWasShown(shown);
    setLeaving(!shown && !reducedMotion());
  }
  useEffect(() => {
    if (!leaving) return;
    const t = setTimeout(() => setLeaving(false), 120);
    return () => clearTimeout(t);
  }, [leaving]);
  const inside = !focusable && isValidElement<{ 'aria-describedby'?: string }>(children) && children.type !== Fragment ? children : null;
  return (
    <span
      ref={anchor}
      className={`relative inline-flex ${className}`}
      tabIndex={focusable ? 0 : undefined}
      aria-describedby={inside ? undefined : id}
      onPointerEnter={(e) => e.pointerType === 'mouse' && setHover(true)}
      onPointerLeave={() => setHover(false)}
      onFocus={(e) => setFocus(e.target.matches(':focus-visible'))}
      onBlur={() => setFocus(false)}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !shown) return;
        setHover(false);
        setFocus(false);
      }}
    >
      {inside ? cloneElement(inside, { 'aria-describedby': [inside.props['aria-describedby'], id].filter(Boolean).join(' ') }) : children}
      <span id={id} className="sr-only">
        {content}
      </span>
      {(shown || leaving) && (
        <FloatTip anchor={anchor} leaving={!shown}>
          {content}
        </FloatTip>
      )}
    </span>
  );
}
