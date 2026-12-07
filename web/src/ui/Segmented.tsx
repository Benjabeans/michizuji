import type { ReactNode } from 'react';

export interface Segment<T> {
  value: T;
  label: ReactNode;
  /** Accessible name when the label is abbreviated. */
  ariaLabel?: string;
}

/**
 * Segmented control, for switching between views of the same thing: square segments joined on
 * shared 1px borders, no track. 32px, 44px on phones. The selected segment is yellow with an ink
 * edge drawn above its neighbours; `latch` makes it an ink fill instead (a quieter switch, such
 * as the header's layout switch, where yellow is spent elsewhere).
 * `tabs` gives tab semantics (aria-selected), `toggle` a group of pressed buttons.
 */
export function Segmented<T extends string | number>({
  label,
  options,
  value,
  onChange,
  mode = 'toggle',
  variant = 'signal',
  className = '',
}: {
  label: string;
  options: Segment<T>[];
  value: T | null;
  onChange: (v: T) => void;
  mode?: 'tabs' | 'toggle';
  variant?: 'signal' | 'latch';
  className?: string;
}) {
  const onCls = variant === 'signal' ? 'z-[1] border-signal-ink bg-signal text-signal-ink' : 'z-[1] border-ink bg-ink text-card';
  return (
    <div role={mode === 'tabs' ? 'tablist' : 'group'} aria-label={label} className={`inline-flex shrink-0 ${className}`}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={String(o.value)}
            type="button"
            role={mode === 'tabs' ? 'tab' : undefined}
            aria-selected={mode === 'tabs' ? on : undefined}
            aria-pressed={mode === 'toggle' ? on : undefined}
            aria-label={o.ariaLabel}
            onClick={() => onChange(o.value)}
            className={`tap relative -ml-px flex h-11 items-center border px-3 text-[13px] font-medium whitespace-nowrap first:ml-0 focus-visible:z-[2] lg:h-8 ${
              on ? onCls : 'border-rule-strong bg-card text-text-2 hover:bg-sunken hover:text-ink'
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
