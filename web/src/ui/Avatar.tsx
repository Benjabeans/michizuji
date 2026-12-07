import type { Paint } from './paints.ts';

/** The first letter of a name, as a person would write it (works for any script). */
export function initialOf(name: string): string {
  return (Array.from(name.trim())[0] ?? '?').toLocaleUpperCase();
}

/**
 * Square avatar chip: a member's initial on their paint (the dark paint step, with ink text, so
 * every paint passes contrast in both themes). 24px, or 32px with `size="lg"`. Decorative beside
 * a visible name; give `label` when it stands alone.
 */
export function Avatar({ name, paint, size = 'md', label, className = '' }: { name: string; paint: Paint; size?: 'md' | 'lg'; label?: string; className?: string }) {
  return (
    <span
      className={`avatar ${className}`}
      data-color={paint}
      data-size={size === 'lg' ? 'lg' : undefined}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      title={label}
    >
      {initialOf(name)}
    </span>
  );
}
