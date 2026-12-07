import { create } from 'zustand';

export interface Toast {
  id: number;
  /** The left status bar: yellow for plain confirmations, amber for warnings, red for problems. */
  tone: 'neutral' | 'ok' | 'warn' | 'danger';
  message: string;
  /** One action as a yellow text button, such as Undo or Fix. Running it dismisses the toast. */
  action?: { label: string; run: () => void };
}

interface ToastState {
  toasts: Toast[];
  pushToast: (t: Omit<Toast, 'id'>) => number;
  dismissToast: (id: number) => void;
}

let nextId = 1;

/**
 * Toasts: one at a time, a newer one replaces the old. They leave by themselves after 3.5s, or
 * 8s when they carry an action, so there is time to press Undo.
 */
export const useToasts = create<ToastState>((set) => ({
  toasts: [],
  pushToast: (t) => {
    const id = nextId++;
    set({ toasts: [{ ...t, id }] });
    setTimeout(() => set((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) })), t.action ? 8000 : 3500);
    return id;
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) })),
}));

/** Shorthand for use outside React (after an edit, in a store action). */
export const pushToast = (t: Omit<Toast, 'id'>) => useToasts.getState().pushToast(t);
export const dismissToast = (id: number) => useToasts.getState().dismissToast(id);
