import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pushToast, useToasts } from './toastStore.ts';

const shown = () => useToasts.getState().toasts.map((t) => t.message);

beforeEach(() => {
  vi.useFakeTimers();
  useToasts.setState({ toasts: [] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('toasts', () => {
  it('leave by themselves, later when they carry an action', () => {
    pushToast({ tone: 'neutral', message: 'Saved' });
    vi.advanceTimersByTime(3400);
    expect(shown()).toEqual(['Saved']);
    vi.advanceTimersByTime(200);
    expect(shown()).toEqual([]);

    pushToast({ tone: 'neutral', message: 'Deleted', action: { label: 'Undo', run: () => {} } });
    vi.advanceTimersByTime(7900);
    expect(shown()).toEqual(['Deleted']);
    vi.advanceTimersByTime(200);
    expect(shown()).toEqual([]);
  });

  it('keep a problem up until it is dismissed or replaced', () => {
    const id = pushToast({ tone: 'danger', message: 'That trip file has a problem' });
    vi.advanceTimersByTime(60_000);
    expect(shown()).toEqual(['That trip file has a problem']);
    useToasts.getState().dismissToast(id);
    expect(shown()).toEqual([]);

    pushToast({ tone: 'danger', message: 'That trip file has a problem' });
    pushToast({ tone: 'neutral', message: 'Opened' });
    expect(shown()).toEqual(['Opened']);
  });

  it('take away a problem once it has been put right, and nothing else', () => {
    pushToast({ tone: 'danger', message: 'That trip file has a problem' });
    useToasts.getState().dismissProblems();
    expect(shown()).toEqual([]);
    pushToast({ tone: 'neutral', message: 'Deleted', action: { label: 'Undo', run: () => {} } });
    const before = useToasts.getState();
    useToasts.getState().dismissProblems();
    expect(useToasts.getState()).toBe(before);
    expect(shown()).toEqual(['Deleted']);
  });
});
