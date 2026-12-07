import { useEffect, useRef, type ComponentProps, type ReactNode, type RefObject } from 'react';
import { Search, X } from 'lucide-react';

/**
 * Text field: square, 32px (44px on phones, at 16px so phones don't zoom), 1px --rule-strong,
 * ink on hover. Focused, the frame thickens to 2px with the yellow halo. `display` sets the value
 * in Grotesk 600 15px, for times and amounts. Label it with a <label htmlFor>, AttrRow's
 * `labelFor`, or aria-label.
 */
export function Field({ display = false, className = '', ...rest }: ComponentProps<'input'> & { display?: boolean }) {
  return <input {...rest} data-display={display || undefined} className={`field ${className}`} />;
}

/** Multi-line text field with the same frame and focus. */
export function TextArea({ className = '', ...rest }: ComponentProps<'textarea'>) {
  return <textarea {...rest} className={`field ${className}`} />;
}

/** True when a key press is going into something editable, so a page shortcut should leave it alone. */
function typingIn(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target.matches('input, textarea, select, [role=combobox]');
}

/**
 * Search field: square, 36px (44px on phones). The icon sits in its own cell behind a divider;
 * on focus the frame thickens to 2px ink and the icon cell fills yellow. A clear button shows
 * once there's text, and the `/` key chip while the field isn't focused. With `hotkey`, pressing
 * `/` anywhere outside a field focuses it.
 */
export function SearchField({
  label,
  value,
  onChange,
  hotkey = false,
  inputRef,
  className = '',
  ...rest
}: Omit<ComponentProps<'input'>, 'value' | 'onChange' | 'ref'> & {
  /** Accessible name, read before the placeholder. */
  label: string;
  value: string;
  onChange: (value: string) => void;
  hotkey?: boolean;
  inputRef?: RefObject<HTMLInputElement | null>;
}) {
  const own = useRef<HTMLInputElement>(null);
  const ref = inputRef ?? own;

  useEffect(() => {
    if (!hotkey) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey || typingIn(e.target)) return;
      e.preventDefault();
      ref.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hotkey, ref]);

  return (
    <label className={`search-field ${className}`}>
      <span className="sr-only">{label}</span>
      <span className="search-field-icon" aria-hidden>
        <Search />
      </span>
      <input
        ref={ref}
        type="search"
        autoComplete="off"
        spellCheck={false}
        {...rest}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && value) {
            e.preventDefault();
            onChange('');
          }
          rest.onKeyDown?.(e);
        }}
        className="[&::-webkit-search-cancel-button]:appearance-none"
      />
      {value && (
        <button
          type="button"
          className="search-field-clear"
          aria-label="Clear search"
          onClick={() => {
            onChange('');
            ref.current?.focus();
          }}
        >
          <X />
        </button>
      )}
      {hotkey && (
        <span className="key-chip" aria-hidden>
          /
        </span>
      )}
    </label>
  );
}

/** Checkbox with its label; the whole row is the hit target. */
export function Checkbox({ label, className = '', ...rest }: Omit<ComponentProps<'input'>, 'type'> & { label: ReactNode }) {
  return (
    <label className={`check-row ${className}`}>
      <input type="checkbox" className="checkbox" {...rest} />
      <span>{label}</span>
    </label>
  );
}

/** Radio with its label. Give radios of one set the same `name`. */
export function Radio({ label, className = '', ...rest }: Omit<ComponentProps<'input'>, 'type'> & { label: ReactNode }) {
  return (
    <label className={`check-row ${className}`}>
      <input type="radio" className="radio" {...rest} />
      <span>{label}</span>
    </label>
  );
}
