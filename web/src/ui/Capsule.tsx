import type { ComponentProps, ReactNode } from 'react';
import { X } from 'lucide-react';

type Variant = 'primary' | 'secondary' | 'danger' | 'strip';

// Each variant darkens a step while held down, so a tap shows on touch screens too (no hover there).
const BODY: Record<Variant, string> = {
  primary: 'cap-tex border-signal-ink bg-signal text-signal-ink not-disabled:hover:brightness-95 not-disabled:active:brightness-90',
  secondary:
    'border-ink bg-card text-ink aria-pressed:bg-ink aria-pressed:text-card [&:not(:disabled,[aria-pressed=true]):hover]:bg-sunken [&:not(:disabled,[aria-pressed=true]):active]:bg-rule',
  danger:
    'border-ink bg-card text-danger not-disabled:hover:bg-danger-wash not-disabled:active:bg-[color-mix(in_oklab,var(--danger)_20%,var(--card))]',
  strip: 'border-strip-2 bg-strip-2 text-on-strip not-disabled:hover:border-on-strip-2 not-disabled:active:border-on-strip',
};
const CIRCLE: Record<Variant, string> = {
  primary: 'border-signal-ink bg-signal-ink text-white',
  secondary: 'border-current',
  danger: 'border-danger',
  strip: 'border-on-strip-2',
};

interface CapsuleOwn {
  variant?: Variant;
  /** The icon in the trailing circle (✓, +, →). Destructive capsules default to ✕; pass null for none. */
  icon?: ReactNode;
  className?: string;
  children?: ReactNode;
}
export type CapsuleProps =
  | (CapsuleOwn & Omit<ComponentProps<'button'>, keyof CapsuleOwn> & { href?: undefined })
  | (CapsuleOwn & Omit<ComponentProps<'a'>, keyof CapsuleOwn> & { href: string });

/**
 * Capsule button: 32px (44px on phones), label then a trailing 20px circle holding the icon.
 * One primary per view. Given `href`, it renders a link with the same look.
 */
export function Capsule(props: CapsuleProps) {
  const { variant = 'secondary', icon: given, children, className = '', ...rest } = props;
  const icon = given === undefined && variant === 'danger' ? <X /> : given;
  const cls = `tap inline-flex h-11 shrink-0 items-center gap-2 rounded-full border text-[13px] font-semibold whitespace-nowrap no-underline disabled:opacity-40 lg:h-8 ${
    icon ? 'pr-[5px] pl-3.5' : 'px-3.5'
  } ${BODY[variant]} ${className}`;
  const inner = (
    <>
      {children}
      {icon && (
        <span className={`grid size-5 shrink-0 place-items-center rounded-full border [&>svg]:size-3 [&>svg]:stroke-[2.5] ${CIRCLE[variant]}`} aria-hidden>
          {icon}
        </span>
      )}
    </>
  );
  if (rest.href !== undefined) {
    return (
      <a {...(rest as ComponentProps<'a'>)} className={cls}>
        {inner}
      </a>
    );
  }
  const { type = 'button', ...button } = rest as ComponentProps<'button'>;
  return (
    <button type={type} {...button} className={cls}>
      {inner}
    </button>
  );
}

/**
 * Toggle chip: a square key standing on its own, the same look as the switch bank. Pressed: ink
 * fill, lamp lit. A custom icon (a lock) takes the lamp's place. Chips set values; an action that
 * only looks like a choice is a capsule.
 */
export function Chip({
  on,
  icon,
  children,
  className = '',
  ...rest
}: Omit<ComponentProps<'button'>, 'type'> & { on: boolean; icon?: ReactNode }) {
  return (
    <button type="button" aria-pressed={on} {...rest} className={`chip tap ${className}`}>
      {icon ?? <span className="lamp" aria-hidden />}
      {children}
    </button>
  );
}

/** Text button: an ink label with no chrome, underlined on hover. For Undo, Copy, Show again. */
export function TextButton({ className = '', type = 'button', ...rest }: ComponentProps<'button'>) {
  return (
    <button
      type={type}
      {...rest}
      className={`tap inline-flex items-center gap-1 font-semibold underline-offset-2 not-disabled:hover:underline disabled:opacity-40 ${className}`}
    />
  );
}
