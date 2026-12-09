import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { reducedMotion } from './ExitGhost.tsx';

/**
 * Menu button: opens a dark panel (--strip, 1px edge, float shadow), focuses its first item,
 * moves with the arrow keys, and closes on outside click, Tab, Escape or choosing an item (the
 * last two return focus to the button). It fades in and, however it closes, fades back out
 * (inert while it does); reopening cancels the fade. `children` gets `close`, to call after an item acts.
 */
export function Menu({
  trigger,
  children,
  align = 'left',
  label,
  buttonClassName = '',
}: {
  trigger: (open: boolean) => ReactNode;
  children: (close: () => void) => ReactNode;
  align?: 'left' | 'right';
  label: string;
  buttonClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  const show = (next: boolean) => {
    setOpen(next);
    setLeaving(!next && open && !reducedMotion());
  };
  const close = () => show(false);
  // Choosing an item hands focus back to the button (an action that opens something moves it on).
  const choose = () => {
    close();
    button.current?.focus({ preventScroll: true });
  };

  useEffect(() => {
    if (!leaving) return;
    const t = setTimeout(() => setLeaving(false), 120);
    return () => clearTimeout(t);
  }, [leaving]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close();
    };
    // Escape closes only the menu, not a panel listening on the window behind it.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      close();
      button.current?.focus();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    items()[0]?.focus();
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const items = () => menuItems(menu.current);
  const onMenuKey = (e: ReactKeyboardEvent) => menuKeys(e, menu.current, close);

  return (
    <div className="relative flex" ref={ref}>
      <button
        ref={button}
        type="button"
        className={buttonClassName}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        onClick={() => show(!open)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && !open) {
            e.preventDefault();
            show(true);
          }
        }}
      >
        {trigger(open)}
      </button>
      {(open || leaving) && (
        <div
          ref={menu}
          role="menu"
          aria-label={label}
          aria-hidden={!open || undefined}
          inert={!open}
          onKeyDown={onMenuKey}
          className={`on-strip menu-panel absolute top-full z-40 mt-1.5 min-w-56 ${
            open ? 'fade-in' : 'fade-out'
          } ${align === 'right' ? 'right-0' : 'left-0'}`}
        >
          {children(choose)}
        </div>
      )}
    </div>
  );
}

/** A menu's items that can take focus, in order. */
export function menuItems(menu: HTMLElement | null): HTMLElement[] {
  return [...(menu?.querySelectorAll<HTMLElement>('[role^=menuitem]:not(:disabled)') ?? [])];
}

/** Arrow keys, Home and End move through a menu's items; Tab closes it. */
export function menuKeys(e: ReactKeyboardEvent, menu: HTMLElement | null, close: () => void) {
  const list = menuItems(menu);
  const at = list.indexOf(document.activeElement as HTMLElement);
  const go = (i: number) => {
    e.preventDefault();
    list[(i + list.length) % list.length]?.focus();
  };
  if (e.key === 'ArrowDown') go(at + 1);
  else if (e.key === 'ArrowUp') go(at - 1);
  else if (e.key === 'Home') go(0);
  else if (e.key === 'End') go(list.length - 1);
  else if (e.key === 'Tab') close();
}

/**
 * Menu row on the dark panel: 32px (44px on phones), white 13px, --strip-2 on hover. `current`
 * marks the selected item with the yellow fill. `checked` makes it one of a set of choices (a
 * radio item), checked or not; the checked one is current. Icons go first, at 14px.
 */
export function MenuItem({
  onClick,
  children,
  danger,
  disabled,
  current,
  checked,
  quiet,
}: {
  onClick: () => void;
  children: ReactNode;
  danger?: boolean;
  disabled?: boolean;
  current?: boolean;
  checked?: boolean;
  /** Not where a menu's focus starts: a row that is beside the point of the menu (its way back, its heading). */
  quiet?: boolean;
}) {
  current ||= checked;
  return (
    <button
      type="button"
      role={checked === undefined ? 'menuitem' : 'menuitemradio'}
      aria-checked={checked}
      disabled={disabled}
      aria-current={(checked === undefined && current) || undefined}
      data-quiet={quiet || undefined}
      onClick={onClick}
      className={`flex h-11 w-full items-center gap-2.5 px-3 text-left text-[13px] focus-visible:outline-offset-[-2px] disabled:opacity-40 lg:h-8 [&>svg]:size-3.5 [&>svg]:shrink-0 ${
        current ? 'on-signal' : `enabled:hover:bg-strip-2 focus-visible:bg-strip-2 ${danger ? 'text-danger' : 'text-ink'}`
      }`}
    >
      {children}
    </button>
  );
}

/** A menu row that goes somewhere else: a link, opened in a new tab. Looks like the rows beside it. */
export function MenuLink({ href, onClick, children }: { href: string; onClick?: () => void; children: ReactNode }) {
  return (
    <a
      role="menuitem"
      href={href}
      target="_blank"
      rel="noopener"
      onClick={onClick}
      className="flex h-11 w-full items-center gap-2.5 px-3 text-left text-[13px] text-ink no-underline hover:bg-strip-2 focus-visible:bg-strip-2 focus-visible:outline-offset-[-2px] lg:h-8 [&>svg]:size-3.5 [&>svg]:shrink-0"
    >
      {children}
    </a>
  );
}

/** A 1px rule between groups of items. */
export function MenuDivider() {
  return <div className="my-1 h-px bg-strip-edge" role="separator" />;
}
