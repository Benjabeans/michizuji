import { useEffect } from 'react';
import { canEdit } from '@shared';
import { closePanel, redo, undo } from './store/actions.ts';
import { setNotifySink } from './store/notify.ts';
import { useTrip } from './store/trip.ts';
import { useUi } from './store/ui.ts';
import { Planner } from './shell/Planner.tsx';
import { Start } from './shell/Start.tsx';
import { Toasts, pushToast } from './ui/index.ts';

setNotifySink((note) => pushToast({ tone: note.tone === 'error' ? 'danger' : 'neutral', message: note.text, action: note.action }));

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
}

export function App() {
  const open = useTrip((s) => s.state !== null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      // A shared trip that may only be looked at has nothing to undo: the keys do nothing there.
      const role = useTrip.getState().role;
      const edits = role === null || canEdit(role);
      if (mod && e.key.toLowerCase() === 'z' && !isTyping(e.target)) {
        e.preventDefault();
        if (!edits) return;
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if (mod && e.key.toLowerCase() === 'y' && !isTyping(e.target)) {
        e.preventDefault();
        if (edits) redo();
        return;
      }
      if (e.key === 'Escape' && !e.defaultPrevented) {
        const ui = useUi.getState();
        // First the panel, then the selection.
        if (ui.panel) closePanel();
        else if (ui.selectedId) ui.select(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <>
      {open ? <Planner /> : <Start />}
      <Toasts className="bottom-4" />
    </>
  );
}
