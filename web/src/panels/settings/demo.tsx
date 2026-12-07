// Demo page for the settings, day, stay and place panels (web/panels-demo.html). Loads the
// made-up trip in seed/demo.json into the store; the panel shown follows the store's open panel.
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource-variable/space-grotesk/wght.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import '../../styles.css';
import { candidatePlaces } from '@shared';
import type { TripState } from '@shared';
import { loadSeed } from '../../lib/files.ts';
import { redo, undo } from '../../store/actions.ts';
import { setNotifySink } from '../../store/notify.ts';
import { useTrip } from '../../store/trip.ts';
import { useUi, type Panel } from '../../store/ui.ts';
import { SheetFrame, Toasts, pushToast } from '../../ui/index.ts';
import { DayPanel } from '../DayPanel.tsx';
import { PlacePanel } from '../PlacePanel.tsx';
import { SettingsPanel } from '../SettingsPanel.tsx';
import { StayPanel } from '../StayPanel.tsx';

// For scripted checks of the demo.
Object.assign(window, { demoStores: { useTrip, useUi } });

setNotifySink((note) => pushToast({ tone: note.tone === 'error' ? 'danger' : 'neutral', message: note.text, action: note.action }));

function Shown({ state, panel }: { state: TripState; panel: NonNullable<Panel> }) {
  const close = () => useUi.getState().openPanel(null);
  switch (panel.kind) {
    case 'settings':
      return <SettingsPanel state={state} onClose={close} />;
    case 'day':
      return <DayPanel state={state} date={panel.date} onClose={close} />;
    case 'stay':
      return <StayPanel state={state} id={panel.id} onClose={close} />;
    case 'place':
      return <PlacePanel state={state} id={panel.id} onClose={close} />;
    case 'event': {
      // The event panel is built elsewhere; this stands in for it.
      const ev = state.events[panel.id];
      return ev ? (
        <SheetFrame kind="Event" title={ev.title || 'Untitled'} crumb={ev.date} onClose={close}>
          <p className="text-text-2">The event panel is not part of this demo.</p>
        </SheetFrame>
      ) : null;
    }
  }
}

function Demo() {
  const state = useTrip((s) => s.state);
  const panel = useUi((s) => s.panel);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    void loadSeed('demo.json').then((file) => {
      if (!file) return setFailed(true);
      useTrip.getState().open(file);
      useUi.getState().openPanel({ kind: 'settings' });
    });
  }, []);

  const candidate = state ? candidatePlaces(state)[0] : undefined;
  const choices: { label: string; panel: NonNullable<Panel> }[] = [
    { label: 'Settings', panel: { kind: 'settings' } },
    { label: 'Day Dec 28', panel: { kind: 'day', date: '2026-12-28' } },
    { label: 'Stay s1', panel: { kind: 'stay', id: 's1' } },
    { label: 'Place p-mount', panel: { kind: 'place', id: 'p-mount' } },
    { label: 'Place p-unknown', panel: { kind: 'place', id: 'p-unknown' } },
    ...(candidate ? [{ label: `Candidate ${candidate.id}`, panel: { kind: 'place', id: candidate.id } as const }] : []),
  ];
  const same = (a: Panel, b: Panel) => JSON.stringify(a) === JSON.stringify(b);

  return (
    <div className="flex h-dvh flex-col bg-canvas">
      <div className="on-strip flex flex-wrap items-center gap-1.5 px-2 py-1.5" role="toolbar" aria-label="Demo">
        {choices.map((c) => (
          <button
            key={c.label}
            type="button"
            aria-pressed={same(panel, c.panel)}
            onClick={() => useUi.getState().openPanel(c.panel)}
            className="h-7 border border-strip-edge bg-strip-2 px-2.5 text-[12px] aria-pressed:border-signal-ink aria-pressed:bg-signal aria-pressed:font-semibold aria-pressed:text-signal-ink"
          >
            {c.label}
          </button>
        ))}
        <span className="flex-1" />
        <button type="button" className="h-7 border border-strip-edge bg-strip-2 px-2.5 text-[12px]" onClick={undo}>
          Undo
        </button>
        <button type="button" className="h-7 border border-strip-edge bg-strip-2 px-2.5 text-[12px]" onClick={redo}>
          Redo
        </button>
      </div>
      <div className="flex min-h-0 flex-1 justify-center">
        <div className="relative min-h-0 w-[400px] max-w-full border-x border-rule-strong bg-card" data-testid="panel-column">
          {failed && <p className="p-4 text-danger">seed/demo.json did not load.</p>}
          {state && panel ? <Shown state={state} panel={panel} /> : <p className="p-4 text-text-2">{state ? 'No panel is open.' : 'Loading …'}</p>}
        </div>
      </div>
      <Toasts />
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Demo />
  </StrictMode>,
);
