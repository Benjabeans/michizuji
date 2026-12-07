import {
  Children,
  isValidElement,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown } from 'lucide-react';
import { reducedMotion } from './ExitGhost.tsx';

export interface SelectOption {
  value: string;
  label: ReactNode;
  /** Plain text, for type-ahead. */
  text: string;
  disabled: boolean;
}

const textOf = (n: ReactNode): string =>
  typeof n === 'string' || typeof n === 'number'
    ? String(n)
    : Array.isArray(n)
      ? n.map(textOf).join('')
      : isValidElement<{ children?: ReactNode }>(n)
        ? textOf(n.props.children)
        : '';

/** The `<option>` children, as a native select would read them. */
function readOptions(children: ReactNode): SelectOption[] {
  const out: SelectOption[] = [];
  Children.forEach(children, (c) => {
    if (!isValidElement<{ value?: string | number; children?: ReactNode; disabled?: boolean }>(c) || c.type !== 'option') return;
    out.push({ value: String(c.props.value ?? textOf(c.props.children)), label: c.props.children, text: textOf(c.props.children).trim(), disabled: !!c.props.disabled });
  });
  return out;
}

const EDGE = 8;
const GAP = 4;
const MAX_H = 320;

export interface SelectProps {
  value: string | number;
  /** Called with the chosen option's value (shaped like a change event, so `e.target.value` reads it). */
  onChange: (e: { target: { value: string } }) => void;
  /** `<option value disabled>` elements, as for a native select. */
  children: ReactNode;
  className?: string;
  'aria-label'?: string;
  /** For a <label htmlFor> (AttrRow's `labelFor`). */
  id?: string;
  disabled?: boolean;
  /** A custom closed look (a strip chip in the header); the default is the square field. */
  trigger?: (selected: SelectOption | undefined, open: boolean) => ReactNode;
  buttonClassName?: string;
}

/**
 * Select: the square field (32px, 44px on phones, 1px --rule-strong border, caret that flips
 * while open) opening the app's own dark list, never the OS one: the current value is the yellow
 * row, the keyboard-highlighted one --strip-2. A select-only combobox: focus stays on the button;
 * arrows, Home/End, Page Up/Down and typing move through the list; Enter or Space picks, Escape
 * or Tab closes (Escape doesn't also close a panel behind it). The list is fixed in a portal, so
 * panels and scrolling lists don't clip it, and opens upward when there's no room below.
 */
export function Select({ value, onChange, children, className = '', 'aria-label': ariaLabel, id: buttonId, disabled, trigger, buttonClassName }: SelectProps) {
  const options = useMemo(() => readOptions(children), [children]);
  const selectedIndex = options.findIndex((o) => o.value === String(value));
  const selected = options[selectedIndex];
  const [open, setOpen] = useState(false);
  // Closing fades the list out (inert meanwhile); reopening cancels the fade.
  const [leaving, setLeaving] = useState(false);
  const [active, setActive] = useState(-1);
  const [pos, setPos] = useState<{ left: number; top: number; minWidth: number; maxHeight: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: '', at: 0 });
  const id = useId();
  const optionId = (i: number) => `${id}-o${i}`;

  const enabled = (i: number) => i >= 0 && i < options.length && !options[i]!.disabled;
  const step = (from: number, dir: 1 | -1) => {
    for (let i = from + dir; i >= 0 && i < options.length; i += dir) if (enabled(i)) return i;
    return from;
  };
  const firstEnabled = () => step(-1, 1);
  const lastEnabled = () => step(options.length, -1);

  const show = (at = enabled(selectedIndex) ? selectedIndex : firstEnabled()) => {
    setActive(at);
    setLeaving(false);
    setOpen(true);
  };
  const close = () => {
    if (open && !reducedMotion()) setLeaving(true);
    else setPos(null);
    setOpen(false);
  };
  useEffect(() => {
    if (!leaving) return;
    const t = setTimeout(() => {
      setLeaving(false);
      setPos(null);
    }, 120);
    return () => clearTimeout(t);
  }, [leaving]);
  const choose = (i: number) => {
    close();
    if (!enabled(i)) return;
    if (options[i]!.value !== String(value)) onChange({ target: { value: options[i]!.value } });
  };

  // Place the list under the button (or above it), inside the window.
  const place = () => {
    const box = button.current?.getBoundingClientRect();
    const el = list.current;
    if (!box || !el) return;
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    const natural = Math.min(el.scrollHeight + 2, MAX_H);
    const below = vh - box.bottom - GAP - EDGE;
    const above = box.top - GAP - EDGE;
    const down = below >= natural || below >= above;
    const maxHeight = Math.max(80, Math.min(MAX_H, down ? below : above));
    const h = Math.min(natural, maxHeight);
    const w = Math.max(el.offsetWidth, box.width);
    const left = Math.round(Math.min(Math.max(EDGE, box.left), vw - EDGE - w));
    const top = Math.round(down ? box.bottom + GAP : box.top - GAP - h);
    setPos((p) => (p && p.left === left && p.top === top && p.minWidth === box.width && p.maxHeight === maxHeight ? p : { left, top, minWidth: box.width, maxHeight }));
  };
  useLayoutEffect(() => {
    if (open) place();
  });

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!button.current?.contains(t) && !list.current?.contains(t)) close();
    };
    const onScroll = (e: Event) => {
      if (!list.current?.contains(e.target as Node)) place();
    };
    document.addEventListener('pointerdown', onDown);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', place);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', place);
    };
  });

  // Keep the active option in view.
  useLayoutEffect(() => {
    if (!open || !pos) return;
    const el = list.current?.querySelector<HTMLElement>(`#${CSS.escape(optionId(active))}`);
    const box = list.current;
    if (!el || !box) return;
    if (el.offsetTop < box.scrollTop) box.scrollTop = el.offsetTop - 4;
    else if (el.offsetTop + el.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = el.offsetTop + el.offsetHeight - box.clientHeight + 4;
  }, [open, active, pos !== null]);

  /** Type-ahead: the next option starting with what was typed in the last 600ms. */
  const seek = (ch: string) => {
    const now = Date.now();
    const t = typed.current;
    t.text = now - t.at > 600 ? ch : t.text + ch;
    t.at = now;
    const q = t.text.toLowerCase();
    const from = open ? active : selectedIndex;
    // Repeating one letter cycles through the options that start with it.
    const repeat = q.length > 1 && [...q].every((c) => c === q[0]);
    const needle = repeat ? q[0]! : q;
    const start = repeat || q.length === 1 ? from + 1 : Math.max(0, from);
    for (let k = 0; k < options.length; k++) {
      const i = (start + k) % options.length;
      if (enabled(i) && options[i]!.text.toLowerCase().startsWith(needle)) return i;
    }
    return -1;
  };

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    const k = e.key;
    if (!open) {
      if (k === 'ArrowDown' || k === 'ArrowUp' || k === 'Enter' || k === ' ') {
        e.preventDefault();
        show();
      } else if (k === 'Home' || k === 'End') {
        e.preventDefault();
        show(k === 'Home' ? firstEnabled() : lastEnabled());
      } else if (k.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        const i = seek(k);
        show(i >= 0 ? i : undefined);
      }
      return;
    }
    const go = (i: number) => {
      e.preventDefault();
      setActive(i);
    };
    if (k === 'ArrowDown') go(e.altKey ? active : step(active, 1));
    else if (k === 'ArrowUp') {
      if (e.altKey) {
        e.preventDefault();
        choose(active);
      } else go(step(active, -1));
    } else if (k === 'Home') go(firstEnabled());
    else if (k === 'End') go(lastEnabled());
    else if (k === 'PageDown') go(Array.from({ length: 10 }).reduce<number>((i) => step(i, 1), active));
    else if (k === 'PageUp') go(Array.from({ length: 10 }).reduce<number>((i) => step(i, -1), active));
    else if (k === 'Enter' || (k === ' ' && Date.now() - typed.current.at > 600)) {
      e.preventDefault();
      choose(active);
    } else if (k === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (k === 'Tab') close();
    else if (k.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      const i = seek(k);
      if (i >= 0) setActive(i);
    }
  };

  return (
    <span className={`relative inline-flex shrink-0 ${className}`}>
      <button
        ref={button}
        id={buttonId}
        type="button"
        role="combobox"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? `${id}-list` : undefined}
        aria-activedescendant={open && active >= 0 ? optionId(active) : undefined}
        disabled={disabled}
        onClick={() => (open ? close() : show())}
        onKeyDown={onKeyDown}
        onBlur={(e) => {
          if (!list.current?.contains(e.relatedTarget as Node)) close();
        }}
        className={
          buttonClassName ??
          `tnum relative flex h-11 w-full min-w-0 items-center border bg-card pr-7 pl-2 text-left text-[13px] text-ink disabled:opacity-40 lg:h-8 ${
            open ? 'border-ink' : 'border-rule-strong enabled:hover:border-ink'
          }`
        }
      >
        {trigger ? (
          trigger(selected, open)
        ) : (
          <>
            {/* Every label stacked in one cell, only the chosen one visible: the field is as wide as the widest, like a native select. */}
            <span className="grid min-w-0 flex-1">
              {options.map((o, i) => (
                <span key={o.value} className={`truncate [grid-area:1/1] ${i === selectedIndex ? '' : 'invisible'}`} aria-hidden={i !== selectedIndex || undefined}>
                  {o.label}
                </span>
              ))}
            </span>
            <ChevronDown
              className={`pointer-events-none absolute top-1/2 right-2 size-3.5 -translate-y-1/2 text-text-2 transition-transform ${open ? 'rotate-180' : ''}`}
              aria-hidden
            />
          </>
        )}
      </button>
      {(open || leaving) &&
        createPortal(
          <div
            ref={list}
            id={`${id}-list`}
            role="listbox"
            aria-label={ariaLabel}
            aria-hidden={!open || undefined}
            inert={!open}
            tabIndex={-1}
            className={`on-strip menu-panel scroll-thin fixed z-[100] w-max overflow-y-auto overscroll-contain ${open ? 'fade-in' : 'fade-out'}`}
            style={pos ? { left: pos.left, top: pos.top, minWidth: pos.minWidth, maxHeight: pos.maxHeight } : { left: 0, top: 0, visibility: 'hidden' }}
            // Keep focus on the button while the pointer picks.
            onPointerDown={(e) => e.preventDefault()}
          >
            {options.map((o, i) => (
              <div
                key={o.value}
                id={optionId(i)}
                role="option"
                aria-selected={i === selectedIndex}
                aria-disabled={o.disabled || undefined}
                onPointerMove={() => enabled(i) && i !== active && setActive(i)}
                onClick={() => choose(i)}
                className={`tnum flex h-11 cursor-default items-center px-3 text-[13px] whitespace-nowrap lg:h-8 ${
                  o.disabled ? 'opacity-40' : ''
                } ${i === selectedIndex ? 'on-signal' : i === active ? 'bg-strip-2 text-ink' : 'text-ink'} ${
                  i === selectedIndex && i === active ? 'outline-2 -outline-offset-2 outline-signal-ink' : ''
                }`}
              >
                {o.label}
              </div>
            ))}
          </div>,
          document.body,
        )}
    </span>
  );
}
