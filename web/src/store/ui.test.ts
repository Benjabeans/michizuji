import { afterEach, describe, expect, it, vi } from 'vitest';
import { HOUR_PX, HOUR_PX_MAX, HOUR_PX_MIN } from '../plan/timeline.ts';

const PREFS_KEY = 'trip-planner:prefs';

/** A browser's storage, held in a map. */
function storage(saved: Record<string, string> = {}) {
  const kept = new Map(Object.entries(saved));
  return {
    kept,
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  };
}

/** The ui store as a visit with this storage starts it: preferences are read once, when it loads. */
async function visit(store: ReturnType<typeof storage>) {
  vi.resetModules();
  vi.stubGlobal('localStorage', store);
  return (await import('./ui.ts')).useUi;
}

/** A visit with these preferences saved by an earlier one, written out as the storage holds them. */
const withPrefs = (text: string) => visit(storage({ [PREFS_KEY]: text }));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('how tall an hour is on the timeline', () => {
  it('starts at a pixel to the minute', async () => {
    expect((await visit(storage())).getState().hourPx).toBe(HOUR_PX);
  });

  it('is saved with the other preferences and read back on the next visit', async () => {
    const store = storage();
    const first = await visit(store);
    first.getState().setPrefs({ hourPx: 120 });
    expect(first.getState().hourPx).toBe(120);
    expect(JSON.parse(store.kept.get(PREFS_KEY)!)).toMatchObject({ hourPx: 120, layout: 'split' });
    expect((await visit(store)).getState().hourPx).toBe(120);
  });

  it('is read back as a height the grid can use', async () => {
    expect((await withPrefs('{"hourPx":61}')).getState().hourPx).toBe(62);
    expect((await withPrefs('{"hourPx":9000}')).getState().hourPx).toBe(HOUR_PX_MAX);
    expect((await withPrefs('{"hourPx":-4}')).getState().hourPx).toBe(HOUR_PX_MIN);
    // A number too big to be one reads as infinite, which is no height at all.
    expect((await withPrefs('{"hourPx":1e999}')).getState().hourPx).toBe(HOUR_PX);
  });

  it('starts as at first when what was saved is not a number, and the other preferences still hold', async () => {
    for (const text of ['{"hourPx":"120","clock":"12"}', '{"hourPx":null,"clock":"12"}', '{"hourPx":[120],"clock":"12"}']) {
      const ui = (await withPrefs(text)).getState();
      expect(ui.hourPx, text).toBe(HOUR_PX);
      expect(ui.clock, text).toBe('12');
    }
    // Preferences that can't be read at all leave every one as at first.
    expect((await withPrefs('{hourPx')).getState()).toMatchObject({ hourPx: HOUR_PX, clock: '24' });
  });
});
