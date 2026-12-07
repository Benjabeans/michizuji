import { useState, type ChangeEvent, type KeyboardEvent } from 'react';

export interface Draft {
  /** What the field shows: the text being typed, else the stored value. */
  value: string;
  /** Why the typed text can't be used, while it stays in the field. */
  error: string | null;
  /** Applies the typed text now. */
  apply: () => void;
  handlers: {
    onChange: (e: ChangeEvent<HTMLInputElement>) => void;
    onBlur: () => void;
    onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => void;
  };
}

/**
 * A parsed field (a time, a length, an amount). The typed text is kept locally and applied on
 * blur or Enter through `commit`, which returns an error line when it can't read the text: the
 * text then stays, marked invalid, and nothing is stored. Escape puts the stored value back.
 */
export function useDraft(stored: string, commit: (text: string) => string | null): Draft {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const apply = () => {
    if (draft === null) return;
    const problem = draft.trim() === stored.trim() ? null : commit(draft);
    setError(problem);
    if (problem === null) setDraft(null);
  };

  return {
    value: draft ?? stored,
    error,
    apply,
    handlers: {
      onChange: (e) => setDraft(e.target.value),
      onBlur: apply,
      onKeyDown: (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          apply();
        } else if (e.key === 'Escape' && (draft !== null || error !== null)) {
          // Handled here, so the panel stays open.
          e.preventDefault();
          setDraft(null);
          setError(null);
        }
      },
    },
  };
}
