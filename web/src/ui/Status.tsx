import type { ReactNode } from 'react';
import { RotateCw } from 'lucide-react';
import { Capsule } from './Capsule.tsx';
import { Texture } from './Detail.tsx';

/**
 * Error strip: --danger-wash with a 3px red bar on the left, a sentence saying what failed and
 * what to do (`title`, then optional detail in `children`; or just `children`), and a "Try again"
 * secondary capsule when `onRetry` is given. Never apologise. `warn` is the amber version, for
 * something to check rather than something that failed.
 */
export function Notice({
  title,
  children,
  tone = 'danger',
  onRetry,
  retryLabel = 'Try again',
  className = '',
}: {
  title?: ReactNode;
  children?: ReactNode;
  tone?: 'danger' | 'warn';
  onRetry?: () => void;
  retryLabel?: string;
  className?: string;
}) {
  const box = tone === 'danger' ? 'border-danger bg-danger-wash' : 'border-warn bg-[color-mix(in_oklab,var(--warn)_10%,var(--card))]';
  return (
    <div className={`relative isolate overflow-hidden border-l-[3px] px-4 py-3 ${box} ${className}`} role={tone === 'danger' ? 'alert' : 'status'}>
      <Texture kind="corner" small flip />
      {title !== undefined && <p className="font-semibold">{title}</p>}
      {children !== undefined && <div className={title !== undefined ? 'mt-1 text-[13px] text-text-2' : 'text-[13px]'}>{children}</div>}
      {onRetry && (
        <Capsule className="mt-3" icon={<RotateCw />} onClick={onRetry}>
          {retryLabel}
        </Capsule>
      )}
    </div>
  );
}

/**
 * Loading: a 3px yellow bar wipes across a sunken track with a dark line underneath. Put it
 * directly under a strip (the header, or a panel's `//` strip), so the yellow is edged on both sides.
 */
export function LoadingBar({ label = 'Loading …', className = '' }: { label?: ReactNode; className?: string }) {
  return (
    <div className={className} aria-busy="true">
      <span className="box-content block h-[3px] w-full border-b border-signal-ink bg-sunken" aria-hidden>
        <span className="load-bar block h-full w-full bg-signal" />
      </span>
      {label && (
        <p className="px-4 py-3 text-[13px] text-text-2" role="status">
          {label}
        </p>
      )}
    </div>
  );
}
