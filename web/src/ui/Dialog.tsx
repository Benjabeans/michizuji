import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Capsule } from './Capsule.tsx';
import { reducedMotion } from './ExitGhost.tsx';
import { SheetHeader } from './Sheet.tsx';
import { Notice } from './Status.tsx';

/**
 * A modal dialog in the panel style: the `// Title` strip with its close button, a body, then
 * the actions, left-aligned. It is the browser's own modal (`<dialog>`), so the page behind
 * can't be reached and Tab stays inside. It fades in and, however it closes, fades back out.
 * Escape closes it and goes no further, so a panel behind it stays open. Focus starts on the
 * element marked `data-autofocus` (else the first field, else the dialog) and goes back where it
 * was after.
 */
export function Dialog({ open, title, onClose, actions, children }: { open: boolean; title: string; onClose: () => void; actions?: ReactNode; children: ReactNode }) {
  const [shown, setShown] = useState(open);
  const [leaving, setLeaving] = useState(false);
  if (open && (!shown || leaving)) {
    setShown(true);
    setLeaving(false);
  } else if (!open && shown && !leaving) {
    if (reducedMotion()) setShown(false);
    else setLeaving(true);
  }
  useEffect(() => {
    if (!leaving) return;
    const t = setTimeout(() => {
      setLeaving(false);
      setShown(false);
    }, 120);
    return () => clearTimeout(t);
  }, [leaving]);

  // On the body, so it takes none of the colours of where it was opened from (the header's strip).
  return shown
    ? createPortal(
        <Modal title={title} onClose={onClose} actions={actions} leaving={leaving}>
          {children}
        </Modal>,
        document.body,
      )
    : null;
}

function Modal({ title, onClose, actions, leaving, children }: { title: string; onClose: () => void; actions?: ReactNode; leaving: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();

  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const back = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!dialog.open) dialog.showModal();
    (dialog.querySelector<HTMLElement>('[data-autofocus]') ?? dialog.querySelector<HTMLElement>('input, textarea') ?? dialog).focus();
    return () => {
      if (dialog.open) dialog.close();
      // Back to where the person was, when that is still on the page.
      if (back?.isConnected) back.focus({ preventScroll: true });
    };
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby={`${id}-title`}
      tabIndex={-1}
      inert={leaving || undefined}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
      className={`m-auto w-[calc(100%-32px)] max-w-[400px] border border-rule-strong bg-card p-0 text-ink shadow-[var(--float-shadow)] backdrop:bg-black/40 ${
        leaving ? 'fade-out backdrop:[animation:fade-out_120ms_ease-in_forwards]' : 'fade-in backdrop:[animation:fade-in_120ms_ease-out]'
      }`}
    >
      <SheetHeader title={title} id={`${id}-title`} onClose={onClose} />
      <div className="px-4 pt-4 pb-4 text-[14px]">{children}</div>
      {actions && <div className="flex flex-wrap items-center gap-2 border-t border-rule px-4 pt-4 pb-4">{actions}</div>}
    </dialog>
  );
}

/**
 * Asks before something that can't be taken back (deleting, leaving, removing someone). The
 * safe choice has the focus; the other runs `onConfirm`, says when it failed, and closes the
 * dialog when it worked.
 */
export function ConfirmDialog({
  open,
  title,
  confirmLabel,
  cancelLabel = 'Cancel',
  onConfirm,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  confirmLabel: string;
  cancelLabel?: string;
  onConfirm: () => Promise<void> | void;
  onClose: () => void;
  children: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!open) return;
    setBusy(false);
    setError('');
  }, [open]);

  const confirm = async () => {
    setBusy(true);
    setError('');
    try {
      await onConfirm();
      onClose();
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'That did not work. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      title={title}
      onClose={onClose}
      actions={
        <>
          <Capsule variant="danger" disabled={busy} onClick={() => void confirm()}>
            {confirmLabel}
          </Capsule>
          <Capsule icon={null} data-autofocus onClick={onClose}>
            {cancelLabel}
          </Capsule>
        </>
      }
    >
      {children}
      {error && <Notice title={error} className="mt-3" />}
    </Dialog>
  );
}
