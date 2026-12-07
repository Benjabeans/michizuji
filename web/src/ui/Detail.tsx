import type { CSSProperties } from 'react';

/**
 * Contour texture under a positioned, isolated host (detail layer). Decorative, hidden in print
 * and under forced colours. `strip` for header strips, `sheet` for panel header strips, `corner`
 * for an empty corner (bottom-left, or bottom-right with `flip`; 620px, or 520px with `small`).
 * `mat` (corner only) stacks the survey grid on it, for large open fields 200px or taller.
 */
export function Texture({
  kind,
  flip = false,
  small = false,
  mat = false,
}: {
  kind: 'strip' | 'sheet' | 'corner';
  flip?: boolean;
  small?: boolean;
  mat?: boolean;
}) {
  const grid = mat && kind === 'corner';
  return (
    <span className={`tex tex-${kind}`} data-flip={flip || undefined} data-size={small ? 'sm' : undefined} data-mat={grid || undefined} aria-hidden>
      {grid && <i className="tex-mat" />}
    </span>
  );
}

/**
 * Outlined, cropped display type for a real name or state (one per surface, never under live
 * text). Place it inside a positioned box that clips (overflow hidden) and position it with classes.
 */
export function GhostType({ children, className = '', style }: { children: string; className?: string; style?: CSSProperties }) {
  return (
    <span className={`ghost-type ${className}`} style={style} aria-hidden>
      {children}
    </span>
  );
}

/** The 22px fine hatch block placed before `//` in panel headers. */
export function HatchBlock() {
  return <span className="hatch-block" aria-hidden />;
}

/**
 * Day pips: 6px squares, filled for the days that are on (the days showing, days with a booking).
 * Give `label` to describe them in words; otherwise they're decorative.
 */
export function DayPips({ days, label, className = '' }: { days: readonly boolean[]; label?: string; className?: string }) {
  return (
    <span className={`pips ${className}`} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      {days.map((on, i) => (
        <i key={i} data-on={on || undefined} />
      ))}
    </span>
  );
}

/** Ten skewed segments, filled in proportion to value / max. Decorative: say the numbers in text. */
export function SlashMeter({ value, max }: { value: number; max: number }) {
  const on = max > 0 ? Math.min(10, Math.max(0, Math.round((value / max) * 10))) : 0;
  return (
    <span className="slash-meter" aria-hidden>
      {Array.from({ length: 10 }, (_, i) => (
        <i key={i} data-on={i < on || undefined} />
      ))}
    </span>
  );
}
