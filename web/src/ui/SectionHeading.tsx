import type { ReactNode } from 'react';

/**
 * `▌Heading`: a 3 × 14px ink bar and Grotesk 600 13px, 16px above (none when first) and 8px
 * below, with an optional action on the right. Also the part-of-day heading in a day list.
 */
export function SectionHeading({
  children,
  action,
  as: Tag = 'h3',
  className = '',
  id,
}: {
  children: ReactNode;
  action?: ReactNode;
  as?: 'h2' | 'h3' | 'h4';
  className?: string;
  id?: string;
}) {
  return (
    <div className={`mt-4 mb-2 flex items-center gap-2 first:mt-0 ${className}`}>
      <Tag
        id={id}
        className="flex min-w-0 items-center gap-2 font-display text-[13px] leading-tight font-semibold before:h-3.5 before:w-[3px] before:shrink-0 before:bg-ink before:content-['']"
      >
        {children}
      </Tag>
      {action && <span className="ml-auto flex items-center gap-2 text-[12px]">{action}</span>}
    </div>
  );
}
