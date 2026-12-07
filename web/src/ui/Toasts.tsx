import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { useToasts, type Toast } from './toastStore.ts';
import { IconButton } from './IconButton.tsx';
import { TextButton } from './Capsule.tsx';
import { reducedMotion } from './ExitGhost.tsx';

/** Status bar on the left: red for problems, amber for warnings, yellow for plain confirmations. */
const BAR: Record<Toast['tone'], string> = {
  neutral: 'bg-signal',
  ok: 'bg-signal',
  warn: 'bg-warn',
  danger: 'bg-danger',
};

/**
 * One toast: a --strip panel with a 4px status bar, white text, its action as a yellow text
 * button, and a dismiss button. Rendered by <Toasts />; exported for the style guide.
 */
export function ToastCard({ toast, leaving = false, onDismiss }: { toast: Toast; leaving?: boolean; onDismiss: () => void }) {
  return (
    <div
      role={leaving ? undefined : 'status'}
      aria-hidden={leaving || undefined}
      inert={leaving}
      className={`on-strip pointer-events-auto flex w-full max-w-lg items-stretch border border-strip-edge text-[13px] shadow-[var(--float-shadow)] ${
        leaving ? 'fade-out' : 'fade-in'
      }`}
    >
      <span className={`w-1 shrink-0 ${BAR[toast.tone]}`} aria-hidden />
      <p className="min-w-0 flex-1 py-2.5 pr-2 pl-3.5">{toast.message}</p>
      <div className="flex shrink-0 items-center gap-3 pr-2">
        {toast.action && (
          <TextButton
            className="text-signal"
            onClick={() => {
              toast.action!.run();
              onDismiss();
            }}
          >
            {toast.action.label}
          </TextButton>
        )}
        <IconButton label="Dismiss" onClick={onDismiss} tone="quiet" size={26}>
          <X />
        </IconButton>
      </div>
    </div>
  );
}

/**
 * The toast region, fixed at the bottom centre (above a 56px phone tab bar; 16px from the bottom
 * on desktop). Mount it once. A toast that times out or is dismissed fades out (inert meanwhile);
 * one replaced by a newer toast just swaps, so two never stack for a moment.
 */
export function Toasts({ className = 'bottom-[4.5rem] lg:bottom-4' }: { className?: string }) {
  const toasts = useToasts((s) => s.toasts);
  const dismiss = useToasts((s) => s.dismissToast);
  const [seen, setSeen] = useState(toasts);
  const [leaving, setLeaving] = useState<Toast[]>([]);
  if (seen !== toasts) {
    setSeen(toasts);
    setLeaving(toasts.length === 0 && !reducedMotion() ? seen : []);
  }
  useEffect(() => {
    if (leaving.length === 0) return;
    const t = setTimeout(() => setLeaving([]), 120);
    return () => clearTimeout(t);
  }, [leaving]);
  const shown = [...toasts.map((t) => ({ t, out: false })), ...leaving.map((t) => ({ t, out: true }))];
  return (
    <div className={`no-print pointer-events-none fixed inset-x-0 z-[60] flex flex-col items-center gap-2 px-3 ${className}`} aria-live="polite">
      {shown.map(({ t, out }) => (
        <ToastCard key={t.id} toast={t} leaving={out} onDismiss={() => dismiss(t.id)} />
      ))}
    </div>
  );
}
