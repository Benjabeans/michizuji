import type { ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import type { Paint } from './paints.ts';

/**
 * Header mark: three 4 × 16px bars (white, yellow, one paint) with 2px gaps, then the app name in
 * Grotesk 600 15px. The bars fill in once on first load. Use it inside an `.on-strip` header.
 */
export function Mark({ name, paint = 'teal', className = '' }: { name?: ReactNode; paint?: Paint; className?: string }) {
  return (
    <div className={`flex shrink-0 items-center gap-2.5 ${className}`}>
      <span className="mark" data-color={paint} aria-hidden>
        <i className="mark-bar" />
        <i className="mark-bar" />
        <i className="mark-bar" />
      </span>
      {name && <span className="font-display text-[15px] font-semibold tracking-[-0.01em] whitespace-nowrap">{name}</span>}
    </div>
  );
}

/**
 * A picker chip on a strip: square, 28px, --strip-2, white text, caret that flips while open.
 * It's the look only: render it as the `trigger` of a Select or Menu (which give it a 44px hit
 * area on phones with `tap`), or put the `.strip-chip` class on your own button.
 */
export function StripChip({ children, open = false, caret = true, className = '' }: { children: ReactNode; open?: boolean; caret?: boolean; className?: string }) {
  return (
    <span className={`strip-chip ${className}`} data-open={open || undefined}>
      {children}
      {caret && <ChevronDown aria-hidden />}
    </span>
  );
}

export interface TabItem<T> {
  value: T;
  label: string;
  /** A 20px Lucide icon. */
  icon: ReactNode;
  /** A small count over the icon. */
  badge?: ReactNode;
  /** The badge counts problems: a red block. */
  alert?: boolean;
}

/**
 * Phone tab bar: a 56px strip of equal tabs, each a 20px icon over its label. The current tab is
 * a yellow block with ink text and icon (`aria-current="page"`). Position it yourself (fixed to
 * the bottom on phones, hidden from 1024px).
 */
export function TabBar<T extends string>({
  label,
  items,
  value,
  onChange,
  className = '',
}: {
  label: string;
  items: TabItem<T>[];
  value: T;
  onChange: (v: T) => void;
  className?: string;
}) {
  return (
    <nav
      className={`no-print on-strip grid h-14 border-t border-strip-edge ${className}`}
      style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}
      aria-label={label}
    >
      {items.map((it) => {
        const on = it.value === value;
        return (
          <button
            key={it.value}
            type="button"
            onClick={() => onChange(it.value)}
            aria-current={on ? 'page' : undefined}
            className={`relative flex flex-col items-center justify-center gap-0.5 text-[12px] font-medium focus-visible:outline-offset-[-3px] [&>svg]:size-5 ${
              on ? 'on-signal' : 'text-on-strip-2 hover:text-on-strip'
            }`}
          >
            {it.icon}
            {it.label}
            {it.badge !== undefined && (
              <span
                className={`tnum absolute top-1.5 left-1/2 ml-2.5 min-w-4 px-1 text-center text-[10px] leading-4 font-semibold ${
                  it.alert ? 'bg-danger-fill text-white' : on ? 'bg-signal-ink text-signal' : 'bg-on-strip text-strip'
                }`}
              >
                {it.badge}
              </span>
            )}
          </button>
        );
      })}
    </nav>
  );
}
