import type { ComponentProps, ReactNode } from 'react';
import type { Paint } from '@shared';
import { AttrRow, Field, XGlyph } from '../../ui/index.ts';
import { webUrl } from './parse.ts';
import type { Draft } from './useDraft.ts';

/**
 * An attribute row. `grow` lets the value take the rest of the width (text fields); `wrap` moves
 * the value under the label, still right-aligned, when the two don't fit on one line.
 */
export function Row({ grow = false, wrap = false, className = '', ...rest }: ComponentProps<typeof AttrRow> & { grow?: boolean; wrap?: boolean }) {
  // Labels share a minimum width, so fields that fill the row start in one column.
  const cls = `[&>:first-child]:min-w-[84px] ${grow ? '[&>:last-child]:flex-1' : ''} ${wrap ? 'flex-wrap gap-y-1.5 [&>:last-child]:ml-auto [&>:last-child]:flex-wrap' : ''} ${className}`;
  return <AttrRow {...rest} className={cls} />;
}

/** A Field bound to a draft (see useDraft), tied to its error line and any hint. */
export function DraftInput({
  draft,
  errorId,
  hintId,
  className = '',
  ...rest
}: Omit<ComponentProps<typeof Field>, 'value' | 'onChange' | 'onBlur' | 'onKeyDown'> & { draft: Draft; errorId: string; hintId?: string }) {
  const describedBy = [draft.error ? errorId : '', hintId ?? ''].filter(Boolean).join(' ');
  return (
    <Field
      autoComplete="off"
      spellCheck={false}
      {...rest}
      className={`text-left ${className}`}
      value={draft.value}
      {...draft.handlers}
      aria-invalid={draft.error ? true : undefined}
      aria-describedby={describedBy || undefined}
    />
  );
}

/** The line under a field that can't be read. Always present, so screen readers hear it appear. */
export function FieldError({ id, error }: { id: string; error: string | null }) {
  return (
    <p
      id={id}
      aria-live="polite"
      className={error ? 'flex items-start justify-end gap-1.5 pt-0.5 pb-1.5 text-right text-[11.5px] leading-[1.35] text-danger' : 'sr-only'}
    >
      {error && (
        <>
          <XGlyph className="mt-[3px] size-2" />
          {error}
        </>
      )}
    </p>
  );
}

/** A secondary line under a group of rows. */
export function Hint({ id, children }: { id?: string; children: string }) {
  return (
    <p id={id} className="mt-1.5 text-[11.5px] leading-[1.35] text-text-2">
      {children}
    </p>
  );
}

/** A small square of a category's paint. */
export function Swatch({ paint }: { paint: Paint }) {
  return <span data-color={paint} className="inline-block size-2.5 shrink-0 bg-paint" aria-hidden />;
}

/**
 * Rows of a label and a value to read, for a trip that may only be looked at. A row with
 * nothing in it is left out, and the last has no rule under it.
 */
export function ReadRows({ rows }: { rows: [label: string, value: ReactNode][] }) {
  const shown = rows.filter(([, value]) => value !== null && value !== undefined && value !== false && value !== '');
  return (
    <>
      {shown.map(([label, value], i) => (
        <Row key={label} label={label} wrap last={i === shown.length - 1}>
          <span className="min-w-0 [overflow-wrap:anywhere]">{value}</span>
        </Row>
      ))}
    </>
  );
}

/** Notes to read, as they were written: their lines kept. */
export function ReadNotes({ text, className = '' }: { text: string; className?: string }) {
  return <p className={`py-2 whitespace-pre-line [overflow-wrap:anywhere] ${className}`}>{text.trim()}</p>;
}

/** A link to read: one that opens, in a new tab, where it is a web address, else the words as they were typed. */
export function ReadLink({ url, label }: { url: string; label?: string }) {
  const href = webUrl(url);
  if (!href) return <>{url.trim()}</>;
  return (
    <a className="link" href={href} target="_blank" rel="noopener">
      {label ?? hostOf(href)}
    </a>
  );
}

/** The site a link goes to, for a readout: "example.com". */
export function hostOf(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, '');
  } catch {
    return url;
  }
}
