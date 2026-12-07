import type { ReactNode } from 'react';
import { XGlyph } from './Glyphs.tsx';

const SIZE = { S: 'text-[16px]', H: 'text-[18px]', M: 'text-[20px]', L: 'text-[28px]' } as const;

/**
 * A number that matters, read as `value /max`: a micro caps label, the value in Grotesk 500,
 * then a thin space and `/max` at 55% in --text-2. Sizes S 16px, M 20px, L 28px (H 18px fits the
 * header strip). `meter` (0 to 1) draws the 3px bar underneath: ink on paper, yellow on strips.
 * `over` marks a value past its cap: a ✕ after it and a red meter. Works unchanged on strips.
 * `srText` replaces what screen readers hear with one sentence ("7 of 14 days").
 */
export function Readout({
  label,
  value,
  max,
  unit,
  size = 'M',
  meter,
  over = false,
  srText,
  className = '',
  valueClassName = '',
  after,
}: {
  label?: ReactNode;
  value: ReactNode;
  max?: ReactNode;
  unit?: ReactNode;
  size?: keyof typeof SIZE;
  meter?: number;
  over?: boolean;
  srText?: string;
  className?: string;
  valueClassName?: string;
  /** Inline content after the value (an icon, for instance). */
  after?: ReactNode;
}) {
  const pct = meter === undefined ? 0 : Math.max(0, Math.min(1, meter)) * 100;
  return (
    <div className={`flex min-w-0 flex-col gap-1 ${className}`}>
      {srText && <span className="sr-only">{srText}</span>}
      <div className="flex min-w-0 flex-col gap-1" aria-hidden={srText ? true : undefined}>
        {label !== undefined && <span className="micro whitespace-nowrap text-text-2">{label}</span>}
        <span className={`flex items-baseline font-display leading-none font-medium tracking-[-0.01em] whitespace-nowrap ${SIZE[size]} ${over ? 'text-danger' : ''} ${valueClassName}`}>
          {value}
          {unit !== undefined && <small className="text-[55%] font-medium tracking-normal text-text-2">{unit}</small>}
          {max !== undefined && max !== null && (
            <small className="text-[55%] font-medium tracking-normal text-text-2">
              {' /'}
              {max}
            </small>
          )}
          {over && <XGlyph className="ml-1.5 size-2.5 self-center" />}
          {after}
        </span>
        {meter !== undefined && (
          <span className="meter w-16" data-over={over || undefined}>
            <i style={{ width: `${pct}%` }} />
          </span>
        )}
      </div>
    </div>
  );
}
