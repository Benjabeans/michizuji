import { useId, useState, type ReactNode } from 'react';
import { useUi } from '../../store/ui.ts';
import type { Clock, Theme } from '../../store/ui.ts';
import { Field, KeyRow, SectionHeading, TextButton } from '../../ui/index.ts';
import { Line } from './fields.tsx';

const DAYS: { value: number; label: string; ariaLabel?: string }[] = [
  { value: 0, label: 'Fit', ariaLabel: 'Fit to width' },
  ...[1, 2, 3, 4, 5, 7].map((n) => ({ value: n, label: String(n) })),
];

function Choice({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="py-1.5">
      <p className="mb-1.5 text-text-2" aria-hidden>
        {label}
      </p>
      {children}
    </div>
  );
}

/** Clock, days side by side, theme and the route-search key: kept on this device, not in the trip. */
export function DeviceSection() {
  const clock = useUi((s) => s.clock);
  const daysShown = useUi((s) => s.daysShown);
  const theme = useUi((s) => s.theme);
  const autoTravel = useUi((s) => s.autoTravel);
  const setPrefs = useUi((s) => s.setPrefs);

  return (
    <>
      <SectionHeading>This device</SectionHeading>
      <Line className="!mt-0">These choices stay on this device and are not part of the trip.</Line>
      <Choice label="Clock">
        <KeyRow<Clock>
          label="Clock"
          value={clock}
          onChange={(v) => setPrefs({ clock: v })}
          options={[
            { value: '24', label: '24-hour' },
            { value: '12', label: '12-hour' },
          ]}
        />
      </Choice>
      <Choice label="Days side by side">
        <KeyRow<number> label="Days side by side" value={daysShown} onChange={(v) => setPrefs({ daysShown: v })} options={DAYS.map((d) => ({ ...d, title: d.ariaLabel }))} />
      </Choice>
      <Choice label="Theme">
        <KeyRow<Theme>
          label="Theme"
          value={theme}
          onChange={(v) => setPrefs({ theme: v })}
          options={[
            { value: 'system', label: 'Match the system' },
            { value: 'light', label: 'Light' },
            { value: 'dark', label: 'Dark' },
          ]}
        />
      </Choice>
      <Choice label="Travel between stops">
        <KeyRow<'on' | 'off'>
          label="Travel between stops"
          value={autoTravel ? 'on' : 'off'}
          onChange={(v) => setPrefs({ autoTravel: v === 'on' })}
          options={[
            { value: 'on', label: 'Find automatically' },
            { value: 'off', label: 'Off' },
          ]}
        />
        <Line>
          Wherever no transport is saved between two stops, or between a stop and the night's stay, the fastest way is looked up and shown: a faint block in the plan, the real path on the map. Each
          lookup sends the two positions and the time to Transitous. The answers are kept in this browser.
        </Line>
      </Choice>
      <RouteKey />
    </>
  );
}

/**
 * The person's own key for NAVITIME's route search. Optional: routes are found without it.
 * It is typed here, kept in this browser, and sent nowhere but to the gateway it belongs to.
 */
function RouteKey() {
  const id = useId();
  const saved = useUi((s) => s.navitimeKey);
  const setKey = useUi((s) => s.setNavitimeKey);
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null) setKey(draft);
    setDraft(null);
  };
  return (
    <div className="py-1.5">
      <label htmlFor={id} className="mb-1.5 block text-text-2">
        NAVITIME key for route search (optional)
      </label>
      <div className="flex items-center gap-3">
        <Field
          id={id}
          type="password"
          autoComplete="off"
          spellCheck={false}
          className="min-w-0 flex-1 text-left"
          aria-describedby={`${id}-hint`}
          value={draft ?? saved}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
          }}
        />
        {saved && draft === null && <TextButton onClick={() => setKey('')}>Remove</TextButton>}
      </div>
      <Line id={`${id}-hint`}>
        Routes come from open timetables, which have no fares. With your own RapidAPI key for "NAVITIME Route (totalnavi)" a transport block can ask NAVITIME as well, for fares and estimated times. The
        key stays in this browser and is sent only to RapidAPI.
      </Line>
    </div>
  );
}
