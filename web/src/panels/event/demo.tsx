// Demo page for EventPanel (web/panel-demo.html): the made-up trip in /seed/demo.json, one event
// panel in a 400px column. ?id= picks the event, ?theme=dark the theme. Nothing is saved.
import './demo-isolate.ts';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource-variable/space-grotesk/wght.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import '../../styles.css';
import { NO_BOOKING } from '@shared';
import type { TripEvent, TripFile } from '@shared';
import { setNotifySink } from '../../store/notify.ts';
import { useTrip } from '../../store/trip.ts';
import { useUi } from '../../store/ui.ts';
import { Chip, Toasts, pushToast } from '../../ui/index.ts';
import { EventPanel } from '../EventPanel.tsx';

const CASES = [
  { id: 'g2', label: 'Fixed time' },
  { id: 'e3', label: 'Part of day' },
  { id: 'o1', label: 'Open' },
  { id: 'e8b', label: 'Backup' },
  { id: 'e8', label: 'With a backup' },
  { id: 'f4', label: 'Transit leg' },
];

/** The demo trip has no event without a time or a part; this is one. */
const OPEN_EVENT: TripEvent = {
  id: 'o1',
  date: '2026-12-29',
  pos: 'g',
  partId: null,
  start: null,
  end: null,
  estMin: null,
  title: 'Gundam factory',
  categoryId: 'activity',
  placeId: null,
  backupOf: null,
  cost: null,
  booking: NO_BOOKING,
  url: '',
  notes: '',
};

setNotifySink((note) => pushToast({ tone: note.tone === 'error' ? 'danger' : 'neutral', message: note.text, action: note.action }));

function Demo() {
  const state = useTrip((s) => s.state);
  const panel = useUi((s) => s.panel);
  const clock = useUi((s) => s.clock);
  const [dark, setDark] = useState(document.documentElement.dataset.theme === 'dark');
  const id = panel?.kind === 'event' ? panel.id : null;

  useEffect(() => {
    if (!id) return;
    const url = new URL(location.href);
    url.searchParams.set('id', id);
    history.replaceState(null, '', url);
  }, [id]);

  if (!state) return <p className="p-4">Loading the demo trip …</p>;
  return (
    <div className="flex h-dvh flex-col bg-canvas text-ink">
      <div className="on-strip flex flex-wrap items-center gap-1.5 px-2 py-1.5">
        <span className="mr-2 font-display text-[14px] font-semibold">Event panel</span>
        {CASES.map((c) => (
          <Chip key={c.id} on={id === c.id} onClick={() => useUi.getState().openPanel({ kind: 'event', id: c.id })}>
            {c.label}
          </Chip>
        ))}
        <span className="vrule mx-1" aria-hidden />
        <Chip on={clock === '12'} onClick={() => useUi.getState().setPrefs({ clock: clock === '12' ? '24' : '12' })}>
          12-hour
        </Chip>
        <Chip
          on={dark}
          onClick={() => {
            document.documentElement.dataset.theme = dark ? 'light' : 'dark';
            setDark(!dark);
          }}
        >
          Dark
        </Chip>
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="relative h-full w-full max-w-[400px] border-r border-rule-strong" data-testid="panel-column">
          {id && state.events[id] ? (
            <EventPanel state={state} id={id} onClose={() => useUi.getState().openPanel(null)} />
          ) : (
            <p className="p-4 text-text-2">
              {panel?.kind === 'place' ? `The place panel opens here for ${state.places[panel.id]?.name ?? panel.id}.` : 'No event open. Pick one above.'}
            </p>
          )}
        </div>
      </div>
      <Toasts />
    </div>
  );
}

async function boot() {
  const res = await fetch('/seed/demo.json');
  const file = (await res.json()) as TripFile;
  file.state.events[OPEN_EVENT.id] = OPEN_EVENT;
  useTrip.getState().open(file);
  const id = new URLSearchParams(location.search).get('id') ?? 'g2';
  useUi.getState().openPanel({ kind: 'event', id });
  // For scripted checks.
  Object.assign(window, { demo: { useTrip, useUi } });
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <Demo />
    </StrictMode>,
  );
}

void boot();
