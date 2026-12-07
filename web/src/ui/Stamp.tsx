import type { ReactNode } from 'react';
import { Check } from 'lucide-react';
import { XGlyph } from './Glyphs.tsx';
import type { Paint } from './paints.ts';

export type StampKind = 'outline' | 'solid' | 'warning' | 'error' | 'urgent' | 'tentative';

/**
 * Square status tag in micro caps, 18px. Write the text in sentence case; CSS sets the caps.
 * Error stamps carry a ✕. `check` adds a ✓ (for "Booked"), `hazard` the 10px stripe block on an
 * urgent stamp, `paint` a 4px category strip at the left.
 */
export function Stamp({
  kind = 'outline',
  check = false,
  hazard = false,
  paint,
  children,
  className = '',
  title,
}: {
  kind?: StampKind;
  check?: boolean;
  hazard?: boolean;
  paint?: Paint;
  children: ReactNode;
  className?: string;
  title?: string;
}) {
  return (
    <span className={`tag ${className}`} data-kind={kind} data-hazard={(hazard && kind === 'urgent') || undefined} data-color={paint} title={title}>
      {kind === 'error' && <XGlyph />}
      {children}
      {check && <Check strokeWidth={3} aria-hidden />}
    </span>
  );
}
