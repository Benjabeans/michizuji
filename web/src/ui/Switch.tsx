import type { ComponentProps, ReactNode } from 'react';

/**
 * Switch bank: square switches joined into one ruled strip. Each switch has a lamp that lights
 * when it's on; the whole switch inverts to ink. `fill` spreads the switches across the width.
 */
export function SwitchBank({ label, fill = false, children, className = '' }: { label: string; fill?: boolean; children: ReactNode; className?: string }) {
  return (
    <div role="group" aria-label={label} className={`switch-bank ${className}`} data-fill={fill || undefined}>
      {children}
    </div>
  );
}

/**
 * A switch in a bank: lamp then label. It reports `aria-pressed` and inverts when on. For a
 * single choice, set `on` on exactly one switch of the bank. Given `expanded`, it's a disclosure
 * instead (`aria-expanded`): `on` then only lights the lamp.
 */
export function Switch({
  on,
  expanded,
  children,
  className = '',
  ...rest
}: Omit<ComponentProps<'button'>, 'type'> & { on: boolean; expanded?: boolean }) {
  const disclosure = expanded !== undefined;
  return (
    <button
      type="button"
      aria-pressed={disclosure ? undefined : on}
      aria-expanded={expanded}
      data-on={(disclosure && on) || undefined}
      {...rest}
      className={`switch tap ${className}`}
    >
      <span className="lamp" aria-hidden />
      {children}
    </button>
  );
}

export interface KeyOption<T> {
  value: T;
  label: ReactNode;
  /** Accessible name when the label is abbreviated. */
  ariaLabel?: string;
  title?: string;
  disabled?: boolean;
}

interface KeyRowBase<T> {
  label: string;
  options: KeyOption<T>[];
  className?: string;
}
/** One choice: the pressed key is `value`. */
interface KeyRowSingle<T> extends KeyRowBase<T> {
  value: T | null;
  onChange: (v: T) => void;
  selected?: undefined;
  onToggle?: undefined;
}
/** Several choices: each key toggles. */
interface KeyRowMulti<T> extends KeyRowBase<T> {
  selected: readonly T[];
  onToggle: (v: T) => void;
  value?: undefined;
  onChange?: undefined;
}

/**
 * Key row: joined square keys sharing the row width equally. A pressed key inverts to ink and
 * lights a 6px lamp in its corner. Single choice with `value`/`onChange`, several with
 * `selected`/`onToggle`.
 */
export function KeyRow<T extends string | number>(props: KeyRowSingle<T> | KeyRowMulti<T>) {
  const { label, options, className = '' } = props;
  const isOn = (v: T) => (props.selected !== undefined ? props.selected.includes(v) : props.value === v);
  const press = (v: T) => (props.selected !== undefined ? props.onToggle(v) : props.onChange(v));
  return (
    <div role="group" aria-label={label} className={`key-row ${className}`}>
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          className="key tap"
          aria-pressed={isOn(o.value)}
          aria-label={o.ariaLabel}
          title={o.title}
          disabled={o.disabled}
          onClick={() => press(o.value)}
        >
          <span className="lamp" aria-hidden />
          {o.label}
        </button>
      ))}
    </div>
  );
}
