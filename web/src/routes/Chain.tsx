/**
 * A route drawn small: the chain it is titled by ("Walk → G → JY → Walk", each line as a
 * badge in its own colour) and a strip of the same route to scale, dotted where it is walked.
 * Used by the plan's transport blocks and by the transport panel.
 */
import type { CSSProperties } from 'react';
import type { RouteLeg } from '@shared';
import { chainOf } from './names.ts';
import type { ChainItem } from './names.ts';

/** Black or white, whichever reads better on a line's colour. */
export function inkOn(color: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return '#fff';
  const n = parseInt(m[1]!, 16);
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const lum = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  // The crossover where black and white contrast equally.
  return lum > 0.179 ? '#000' : '#fff';
}

/** The fill and text colour of a line's badge. A line with no colour of its own is ink. */
export function lineStyle(color: string | null): CSSProperties {
  return color ? { background: color, color: inkOn(color) } : { background: 'var(--ink)', color: 'var(--card)' };
}

/**
 * One line as a small badge: its code or short name on its colour. A code ("K") is for the eye:
 * read out, the badge is the line's whole name.
 */
export function LineBadge({ label, name, color }: { label: string; name: string; color: string | null }) {
  const coded = name !== '' && name !== label;
  return (
    <span className="tr-line" style={lineStyle(color)} title={coded ? name : undefined}>
      <span aria-hidden={coded || undefined}>{label}</span>
      {coded && <span className="sr-only">{name}</span>}
    </span>
  );
}

export function Chain({ legs, items = chainOf(legs) }: { legs: readonly RouteLeg[]; items?: ChainItem[] }) {
  return (
    <span className="tr-chain">
      {items.map((item, i) => (
        // An arrow stays with what it points at, so a chain that wraps starts its next line with one.
        <span className="tr-step" key={i}>
          {i > 0 && (
            <>
              <span className="tr-arrow" aria-hidden>
                →
              </span>
              <span className="sr-only">, then </span>
            </>
          )}
          {item.kind === 'walk' ? <span className="tr-walk">Walk</span> : <LineBadge label={item.label} name={item.name} color={item.color} />}
        </span>
      ))}
    </span>
  );
}

/** The route to scale: one piece for each walk and ride, as wide as its minutes. */
export function Strip({ legs }: { legs: readonly RouteLeg[] }) {
  const items = chainOf(legs, true);
  if (items.length === 0) return null;
  return (
    <span className="tr-strip" aria-hidden>
      {items.map((item, i) => (
        <i key={i} data-walk={item.kind === 'walk' || undefined} style={{ flexGrow: Math.max(1, item.minutes), background: item.kind === 'ride' ? (item.color ?? 'var(--ink)') : undefined }} />
      ))}
    </span>
  );
}
