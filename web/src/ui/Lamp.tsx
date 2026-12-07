/**
 * Lamp: an 8px square. Unlit it's a dim solid; lit it's yellow with an ink edge. Decorative unless
 * given a label (then it's an image with that name, such as "Here now").
 */
export function Lamp({ on = false, label, className = '' }: { on?: boolean; label?: string; className?: string }) {
  return (
    <span
      className={`lamp ${className}`}
      data-on={on || undefined}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    />
  );
}
