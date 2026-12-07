import type { ComponentProps, ReactNode } from 'react';

const TONE = {
  /** 1px --rule-strong outline, ink border on hover. */
  default: 'border-rule-strong text-ink not-disabled:hover:border-ink',
  /** White outline circle on dark strips. */
  strip: 'border-on-strip-2 text-on-strip not-disabled:hover:border-on-strip',
  /** No outline until hovered (dismiss buttons). */
  quiet: 'border-transparent text-text-2 not-disabled:hover:border-rule-strong not-disabled:hover:text-ink',
  /** The view's primary action as a circle (phones): yellow with an ink edge. */
  primary: 'border-signal-ink bg-signal text-signal-ink not-disabled:hover:brightness-95',
} as const;

const SIZE = {
  30: 'size-[30px] [&>svg]:size-4',
  26: 'size-[26px] [&>svg]:size-3.5',
  44: 'size-11 [&>svg]:size-4',
} as const;

/**
 * Outlined circle with an icon: 30px, 26px small, 44px for phone layouts (the smaller sizes
 * still get a 44px hit area on phones). Pressed (held down, `aria-pressed`, or `data-pressed`
 * for a close button whose panel is leaving): ink fill with a card-coloured icon. Always labelled.
 */
export function IconButton({
  label,
  children,
  tone = 'default',
  size,
  small = false,
  className = '',
  type = 'button',
  ...rest
}: ComponentProps<'button'> & {
  label: string;
  children: ReactNode;
  tone?: keyof typeof TONE;
  size?: keyof typeof SIZE;
  /** Same as size 26 (the old project's prop). */
  small?: boolean;
}) {
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      {...rest}
      className={`tap inline-grid shrink-0 place-items-center rounded-full border disabled:opacity-40 aria-pressed:border-ink aria-pressed:bg-ink aria-pressed:text-card not-disabled:active:border-ink not-disabled:active:bg-ink not-disabled:active:text-card data-pressed:border-ink data-pressed:bg-ink data-pressed:text-card ${SIZE[size ?? (small ? 26 : 30)]} ${TONE[tone]} ${className}`}
    >
      {children}
    </button>
  );
}
