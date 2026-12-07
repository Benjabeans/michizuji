// Demo page for PlaceSearchBox (web/places-demo.html): the box at 420px over a grey stand-in for
// the map, a bias point to switch, and a log of what the box tells its host. Searches are live.
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource-variable/space-grotesk/wght.css';
import '@fontsource/ibm-plex-mono/400.css';
import '../styles.css';
import { formatKm } from '@shared';
import { Segmented, TextButton } from '../ui/index.ts';
import { PlaceSearchBox } from './PlaceSearchBox.tsx';
import type { PlaceHit } from './search.ts';

type Near = 'tokyo' | 'hakodate' | 'none';
const NEAR: Record<Near, { lat: number; lng: number } | null> = {
  tokyo: { lat: 35.6812, lng: 139.7671 },
  hakodate: { lat: 41.7687, lng: 140.7288 },
  none: null,
};

interface Entry {
  n: number;
  at: string;
  call: 'onPick' | 'onPreview' | 'onAddByName';
  text: string;
}

function describe(hit: PlaceHit | null): string {
  if (!hit) return 'null';
  const parts = [hit.name, hit.nameLocal, hit.detail, `${hit.lat.toFixed(5)}, ${hit.lng.toFixed(5)}`, hit.source, hit.km === null ? '' : formatKm(hit.km)];
  return parts.filter(Boolean).join(' | ');
}

function Demo() {
  const [near, setNear] = useState<Near>('tokyo');
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const set = document.documentElement.dataset.theme;
    if (set === 'light' || set === 'dark') return set;
    return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  });
  const [log, setLog] = useState<Entry[]>([]);
  const add = (call: Entry['call'], text: string) =>
    setLog((l) => [{ n: (l[0]?.n ?? 0) + 1, at: new Date().toTimeString().slice(0, 8), call, text }, ...l].slice(0, 200));

  const switchTheme = (t: 'light' | 'dark') => {
    document.documentElement.dataset.theme = t;
    setTheme(t);
  };

  return (
    <div className="flex h-dvh flex-col bg-canvas text-ink">
      <div className="on-strip flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-1.5">
        <span className="type-code mr-1">Place search demo</span>
        <Segmented
          label="Bias point"
          variant="latch"
          value={near}
          onChange={setNear}
          options={[
            { value: 'tokyo', label: 'Tokyo' },
            { value: 'hakodate', label: 'Hakodate' },
            { value: 'none', label: 'None' },
          ]}
        />
        <Segmented
          label="Theme"
          variant="latch"
          value={theme}
          onChange={switchTheme}
          options={[
            { value: 'light', label: 'Light' },
            { value: 'dark', label: 'Dark' },
          ]}
        />
        <span className="type-meta tnum text-text-2">{NEAR[near] ? `near ${NEAR[near]!.lat}, ${NEAR[near]!.lng}` : 'no bias point'}</span>
      </div>

      {/* Stand-in for the map. */}
      <div className="relative min-h-[460px] flex-1 bg-rule p-2">
        <PlaceSearchBox
          className="z-20 w-[420px] max-w-full"
          near={NEAR[near]}
          onPick={(hit) => add('onPick', describe(hit))}
          onPreview={(hit) => add('onPreview', describe(hit))}
          onAddByName={(name) => add('onAddByName', JSON.stringify(name))}
        />
      </div>

      <section className="flex h-[200px] shrink-0 flex-col border-t border-rule-strong bg-card" aria-label="Calls">
        <div className="flex items-center justify-between border-b border-rule px-3 py-1">
          <span className="font-semibold">Calls</span>
          <TextButton onClick={() => setLog([])}>Clear</TextButton>
        </div>
        <ol className="scroll-thin min-h-0 flex-1 overflow-y-auto px-3 py-1" data-testid="log">
          {log.length === 0 && <li className="py-1 text-text-2">Nothing yet. Search, hover, pick.</li>}
          {log.map((e) => (
            <li key={e.n} className="flex gap-3 py-0.5 text-[12px]">
              <span className="tnum shrink-0 font-mono text-text-2">{e.at}</span>
              <span className="w-24 shrink-0 font-semibold">{e.call}</span>
              <span className="min-w-0 [overflow-wrap:anywhere]">{e.text}</span>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Demo />
  </StrictMode>,
);
