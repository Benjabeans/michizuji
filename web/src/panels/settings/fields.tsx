import { useId, useState, type ChangeEvent, type ComponentProps, type KeyboardEvent, type ReactNode } from 'react';
import { Field, TextArea } from '../../ui/index.ts';
import type { Read } from './parse.ts';

/**
 * A parsed field's local draft. Typing changes only the draft; blur or Enter reads it and
 * commits; an unreadable entry stays, marked invalid, with `error` saying what is accepted.
 * Escape puts the stored value back (and doesn't close the panel while there is a draft).
 */
export function useDraft<T>({ shown, read, commit }: { shown: string; read: (text: string) => Read<T>; commit: (value: T) => void }) {
  const errorId = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const revert = () => {
    setDraft(null);
    setError(null);
  };
  const finish = () => {
    if (draft === null) return;
    if (draft === shown) return revert();
    const r = read(draft);
    if (!r.ok) return setError(r.error);
    commit(r.value);
    revert();
  };
  /** Commits text picked from a suggestion, as if typed. */
  const choose = (text: string) => {
    const r = read(text);
    if (!r.ok) {
      setDraft(text);
      return setError(r.error);
    }
    commit(r.value);
    revert();
  };

  return {
    error,
    errorId,
    draft,
    choose,
    input: {
      value: draft ?? shown,
      onChange: (e: ChangeEvent<HTMLInputElement>) => {
        setDraft(e.target.value);
        setError(null);
      },
      onBlur: finish,
      onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          finish();
        } else if (e.key === 'Escape' && draft !== null) {
          e.preventDefault();
          e.stopPropagation();
          revert();
        }
      },
      'aria-invalid': error ? true : undefined,
      'aria-describedby': error ? errorId : undefined,
    },
  };
}

/** One short line under a field: what is wrong (danger) or a plain hint. */
export function Line({ id, tone = 'hint', children, className = '' }: { id?: string; tone?: 'error' | 'hint' | 'warn'; children: ReactNode; className?: string }) {
  const color = tone === 'error' ? 'text-danger' : tone === 'warn' ? 'text-warn' : 'text-text-2';
  return (
    <p id={id} className={`mt-1 mb-1 text-[11.5px] leading-[1.35] ${color} ${className}`}>
      {children}
    </p>
  );
}

/**
 * A text field bound straight to the store. With `required`, clearing it keeps the old value in
 * the trip, shows the empty field marked invalid, and puts the old value back on blur or Escape.
 */
export function BoundText({
  value,
  onValue,
  required,
  errorId,
  onBlankChange,
  ...rest
}: Omit<ComponentProps<'input'>, 'value' | 'onChange'> & {
  value: string;
  onValue: (text: string) => void;
  /** The line shown while the field is empty, such as "Give it a name." */
  required?: boolean;
  errorId?: string;
  onBlankChange?: (blank: boolean) => void;
}) {
  const [blank, setBlank] = useState<string | null>(null);
  const set = (next: string | null) => {
    setBlank(next);
    onBlankChange?.(next !== null);
  };
  return (
    <Field
      {...rest}
      value={blank ?? value}
      aria-invalid={blank !== null || undefined}
      aria-describedby={blank !== null ? errorId : rest['aria-describedby']}
      onChange={(e) => {
        const text = e.target.value;
        if (required && !text.trim()) return set(text);
        if (blank !== null) set(null);
        onValue(text);
      }}
      onBlur={(e) => {
        if (blank !== null) set(null);
        rest.onBlur?.(e);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && blank !== null) {
          e.preventDefault();
          e.stopPropagation();
          set(null);
        }
        rest.onKeyDown?.(e);
      }}
    />
  );
}

/** For a required BoundText: spread `bind` on it, and show its line (id `errorId`) while `blank`. */
export function useRequired() {
  const errorId = useId();
  const [blank, setBlank] = useState(false);
  return { errorId, blank, bind: { required: true, errorId, onBlankChange: setBlank } };
}

/** Notes: a text area bound to the store that grows with its text. */
export function Notes({ value, onValue, ...rest }: Omit<ComponentProps<'textarea'>, 'value' | 'onChange'> & { value: string; onValue: (text: string) => void }) {
  return <TextArea {...rest} value={value} onChange={(e) => onValue(e.target.value)} className="block w-full field-sizing-content" rows={3} />;
}
