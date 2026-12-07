import type { ComponentProps, CSSProperties, ReactNode } from 'react';
import { XGlyph, XMarks } from './Glyphs.tsx';
import type { Paint } from './paints.ts';

/**
 * An event block in a day list (`.cal-block`): the 4px paint strip, a fixed-width time column
 * (always drawn, so titles line up), the title with an optional second line and extra content
 * (`children`, such as a Stamp), and an optional number tag matching the map pin.
 * 44px at least; set `style={{ minHeight }}` to show its length.
 *
 * States, which combine: `selected` (the one yellow block, `aria-pressed`), `ghost` (a preview,
 * hatched and dashed), `conflict` (on a ghost: red dashed border and ✕ corners; on a placed
 * block: a ✕ before the title), `backup` (card fill, dashed; "or" in an empty time column, and
 * stepped in when inside `.cal-list`), `blocked` (reserved time, hatched sunken, never yellow),
 * `hover` (ink outline, for the block linked to a hovered pin). Keyboard focus shows corner
 * brackets. Colour is never the only cue: say clashes and backups in `srText` or visible text.
 */
export function CalBlock({
  paint,
  time,
  end,
  nextDay = false,
  title,
  meta,
  num,
  selected,
  ghost = false,
  conflict = false,
  backup = false,
  blocked = false,
  hover = false,
  fresh = false,
  srText,
  className = '',
  style,
  children,
  type = 'button',
  ...rest
}: Omit<ComponentProps<'button'>, 'title'> & {
  paint?: Paint;
  /** Start time, or a short label for the time column. */
  time?: ReactNode;
  /** Second line of the time column: the end time or a length. */
  end?: ReactNode;
  /** The time is past midnight: "+1" after it. */
  nextDay?: boolean;
  title: ReactNode;
  meta?: ReactNode;
  num?: ReactNode;
  selected?: boolean;
  ghost?: boolean;
  conflict?: boolean;
  backup?: boolean;
  blocked?: boolean;
  hover?: boolean;
  /** Just placed: wipes in once. */
  fresh?: boolean;
  /** Read after the visible text, such as "Backup for Ken-chan ramen" or "Overlaps Kajo Park". */
  srText?: string;
  style?: CSSProperties;
}) {
  return (
    <button
      type={type}
      {...rest}
      className={`cal-block ${className}`}
      style={style}
      data-color={paint}
      data-selected={selected || undefined}
      data-ghost={ghost || undefined}
      data-conflict={conflict ? 'error' : undefined}
      data-status={backup ? 'backup' : undefined}
      data-kind={blocked ? 'block' : undefined}
      data-hover={hover || undefined}
      data-fresh={fresh || undefined}
      aria-pressed={selected}
    >
      <span className="cal-time">
        <span>
          {time ?? (backup ? <span className="cal-or">or</span> : null)}
          {time !== undefined && nextDay && (
            <sup>
              <span aria-hidden>+1</span>
              <span className="sr-only"> next day</span>
            </sup>
          )}
        </span>
        {end !== undefined && <small>{end}</small>}
      </span>
      <span className="cal-body">
        <span className="cal-title">
          {conflict && !ghost && <XGlyph className="cal-alert" />}
          {title}
        </span>
        {meta !== undefined && <span className="cal-meta">{meta}</span>}
        {children}
        {srText && <span className="sr-only">. {srText}</span>}
      </span>
      {num !== undefined && <span className="cal-num">{num}</span>}
      {ghost && conflict && <XMarks />}
      <span className="cal-brk" aria-hidden />
    </button>
  );
}

/**
 * Where an event sits now while a move is previewed (`.cal-was`): no fill, a dashed outline, the
 * label struck through. Decorative; the preview says what moves.
 */
export function CalWas({ time, title, className = '' }: { time?: ReactNode; title: ReactNode; className?: string }) {
  return (
    <div className={`cal-was ${className}`} aria-hidden>
      <span className="cal-time">{time}</span>
      <span className="cal-was-label">{title}</span>
    </div>
  );
}

/**
 * The clash region (`.conflict-band`): red hatch with ✕ corners over the clashing blocks, which
 * stay readable under it. Put it last inside a positioned box holding them (`.cal-clash`); it
 * covers that box unless `style` sets top and height. Decorative: the blocks say they clash.
 */
export function ConflictBand({ severity = 'error', style }: { severity?: 'error' | 'warning'; style?: CSSProperties }) {
  return (
    <div className="conflict-band" data-severity={severity} style={style} aria-hidden>
      {severity === 'error' && <XMarks />}
    </div>
  );
}

/**
 * A map pin in the block language (`.pin`): a square with its number, the paint strip on the
 * left; yellow with an ink border when selected, dashed for a backup, a small hollow square for a
 * candidate. Decorative on its own: label the marker that holds it.
 */
export function Pin({
  n,
  paint,
  selected = false,
  backup = false,
  candidate = false,
  className = '',
}: {
  n?: ReactNode;
  paint?: Paint;
  selected?: boolean;
  backup?: boolean;
  candidate?: boolean;
  className?: string;
}) {
  return (
    <span
      className={`pin ${className}`}
      data-color={paint}
      data-selected={selected || undefined}
      data-status={backup ? 'backup' : undefined}
      data-candidate={candidate || undefined}
      aria-hidden
    >
      {!candidate && n}
    </span>
  );
}
