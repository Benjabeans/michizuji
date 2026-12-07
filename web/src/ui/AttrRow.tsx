import type { ReactNode } from 'react';

/**
 * Attribute row: the label on the left in --text-2, the value on the right in ink (tabular), a
 * dashed hairline below. `labelFor` makes the label a <label> for the control in the value.
 * `last` drops the rule.
 */
export function AttrRow({
  label,
  labelFor,
  last = false,
  children,
  className = '',
}: {
  label: ReactNode;
  labelFor?: string;
  last?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`flex min-h-8 items-center justify-between gap-4 py-1.5 tnum ${last ? '' : 'rule-dash'} ${className}`}>
      {labelFor ? (
        <label htmlFor={labelFor} className="shrink-0 text-text-2">
          {label}
        </label>
      ) : (
        <span className="shrink-0 text-text-2">{label}</span>
      )}
      <span className="flex min-w-0 items-center justify-end gap-2 text-right">{children}</span>
    </div>
  );
}
