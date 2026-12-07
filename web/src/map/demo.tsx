// Demo page for TripMap (web/map-demo.html). Hard-coded stops, no app state.
import { StrictMode, useMemo, useRef, useState, type CSSProperties, type JSX, type PointerEvent as ReactPointerEvent } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource-variable/space-grotesk/index.css';
import { TripMap } from './TripMap.tsx';
import type { MapLine, MapStop } from './types.ts';

type Dataset = 'hakodate' | 'tokyo' | 'tokyo-wide' | 'many' | 'empty';

const BLUE = 'var(--paint-blue)';
const RUST = 'var(--paint-rust)';
const TEAL = 'var(--paint-teal)';

const HAKODATE: MapStop[] = [
  { id: 'market', lat: 41.7718, lng: 140.7262, title: 'Hakodate Morning Market', paint: RUST, n: 1, state: 'placed', detail: 'Stop 1, at 7:00' },
  { id: 'redbrick', lat: 41.7665, lng: 140.7167, title: 'Kanemori Red Brick Warehouse', paint: BLUE, n: 2, state: 'placed', detail: 'Stop 2' },
  { id: 'lunch', lat: 41.7671, lng: 140.7146, title: 'Lucky Pierrot Bay Area', paint: RUST, n: 3, state: 'placed', detail: 'Stop 3, midday' },
  { id: 'lunch-b', lat: 41.7683, lng: 140.7185, title: 'Ajisai ramen, Bay Area', paint: RUST, n: 3, state: 'backup', detail: 'Backup for stop 3' },
  { id: 'hachiman', lat: 41.7641, lng: 140.7119, title: 'Hachiman-zaka', paint: BLUE, n: 4, state: 'placed', detail: 'Stop 4' },
  { id: 'church', lat: 41.7626, lng: 140.7127, title: 'Hakodate Orthodox Church', paint: BLUE, n: 5, state: 'placed', detail: 'Stop 5' },
  { id: 'park', lat: 41.7646, lng: 140.7098, title: 'Motomachi Park', paint: BLUE, n: 6, state: 'placed', detail: 'Stop 6' },
  { id: 'hall', lat: 41.7651, lng: 140.7093, title: 'Old Public Hall of Hakodate Ward', paint: BLUE, n: 7, state: 'placed', detail: 'Stop 7' },
  { id: 'summit', lat: 41.759, lng: 140.704, title: 'Mount Hakodate', paint: BLUE, n: 8, state: 'placed', detail: 'Stop 8, at 15:30. Sunset is about 16:00' },
  { id: 'goryokaku', lat: 41.7947, lng: 140.754, title: 'Goryokaku Tower', paint: BLUE, n: 9, state: 'placed', detail: 'Stop 9' },
  { id: 'station', lat: 41.7737, lng: 140.7264, title: 'Hakodate Station', paint: TEAL, n: 10, state: 'placed', detail: 'Stop 10, at 19:10' },
  { id: 'art', lat: 41.7953, lng: 140.7578, title: 'Hokkaido Museum of Art, Hakodate', paint: BLUE, n: null, state: 'candidate', detail: 'Not placed yet' },
];

const TOKYO: MapStop[] = [
  { id: 'tokyo-st', lat: 35.6812, lng: 139.7671, title: 'Tokyo Station, luggage pick-up', paint: TEAL, n: 1, state: 'placed', detail: 'Stop 1, at 20:45' },
];

const TOKYO_WIDE: MapStop[] = [
  { id: 'tw-1', lat: 35.6812, lng: 139.7671, title: 'Tokyo Station', paint: TEAL, n: 1, state: 'placed' },
  { id: 'tw-2', lat: 35.6984, lng: 139.7731, title: 'Akihabara', paint: BLUE, n: 2, state: 'placed' },
  { id: 'tw-3', lat: 35.7138, lng: 139.7773, title: 'Ueno Park', paint: BLUE, n: 3, state: 'placed' },
  { id: 'tw-4', lat: 35.6717, lng: 139.765, title: 'Ginza', paint: RUST, n: 4, state: 'placed' },
  { id: 'tw-5', lat: 35.6896, lng: 139.7006, title: 'Shinjuku', paint: BLUE, n: 5, state: 'placed' },
];

function manyStops(): MapStop[] {
  // 40 pins in and around central Hakodate, from a fixed seed so screenshots repeat.
  let seed = 7;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const paints = [BLUE, RUST, TEAL, 'var(--paint-violet)'];
  return Array.from({ length: 40 }, (_, i) => ({
    id: `m${i}`,
    lat: 41.758 + rnd() * 0.04,
    lng: 140.7 + rnd() * 0.06,
    title: `Place ${i + 1}`,
    paint: paints[i % paints.length] ?? BLUE,
    n: i < 36 ? i + 1 : null,
    state: i < 32 ? 'placed' : i < 36 ? 'backup' : 'candidate',
    detail: `Stop ${i + 1}`,
  }));
}

const DATA: Record<Dataset, () => MapStop[]> = {
  hakodate: () => HAKODATE,
  tokyo: () => TOKYO,
  'tokyo-wide': () => TOKYO_WIDE,
  many: manyStops,
  empty: () => [],
};

const HOKKAIDO: [[number, number], [number, number]] = [
  [139.3, 41.3],
  [145.9, 45.6],
];

function linesOf(stops: MapStop[]): MapLine[] {
  const coords = stops
    .filter((s) => s.state === 'placed' && s.n !== null)
    .sort((a, b) => (a.n ?? 0) - (b.n ?? 0))
    .map((s): [number, number] => [s.lng, s.lat]);
  return [{ kind: 'link', coords }];
}

function Demo(): JSX.Element {
  const [dataset, setDataset] = useState<Dataset>('hakodate');
  const [stops, setStops] = useState<MapStop[]>(HAKODATE);
  const [selectedId, setSelectedId] = useState<string | null>('summit');
  const [theme, setTheme] = useState<'light' | 'dark'>(() =>
    document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
  );
  const [fitCount, setFitCount] = useState(0);
  const [listWidth, setListWidth] = useState(320);
  const [floating, setFloating] = useState(false);
  const [lastClick, setLastClick] = useState('');
  const [selectCount, setSelectCount] = useState(0);
  const splitRef = useRef<HTMLDivElement>(null);

  const lines = useMemo(() => linesOf(stops), [stops]);
  const fitKey = `${dataset}:${fitCount}`;

  const load = (d: Dataset) => {
    const next = DATA[d]();
    setDataset(d);
    setStops(next);
    setSelectedId(d === 'hakodate' ? 'summit' : null);
  };

  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    setTheme(next);
  };

  const nudge = () =>
    setStops((prev) => prev.map((s, i) => (i === 1 ? { ...s, lat: s.lat + 0.002, lng: s.lng + 0.003 } : s)));
  const dropLast = () => setStops((prev) => prev.slice(0, -1));

  const startDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const left = splitRef.current?.getBoundingClientRect().left ?? 0;
    const move = (ev: PointerEvent) => setListWidth(Math.max(160, Math.min(window.innerWidth - 240, ev.clientX - left)));
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    e.preventDefault();
  };

  return (
    <div className="demo">
      <div className="demo-bar">
        <span className="title">// Trip map demo</span>
        {(['hakodate', 'tokyo', 'tokyo-wide', 'many', 'empty'] as const).map((d) => (
          <button key={d} type="button" aria-pressed={dataset === d} data-testid={`data-${d}`} onClick={() => load(d)}>
            {d}
          </button>
        ))}
        <button type="button" data-testid="fit" onClick={() => setFitCount((c) => c + 1)}>
          Fit all (fitKey)
        </button>
        <button type="button" data-testid="theme" onClick={toggleTheme}>
          Theme: {theme}
        </button>
        <button type="button" data-testid="float" aria-pressed={floating} onClick={() => setFloating((f) => !f)}>
          Floating panel
        </button>
        <button type="button" data-testid="nudge" onClick={nudge}>
          Move stop 2
        </button>
        <button type="button" data-testid="drop" onClick={dropLast}>
          Remove last
        </button>
        <span className="status" data-testid="status">
          sel={selectedId ?? '-'} selects={selectCount} click={lastClick || '-'}
        </span>
      </div>
      <div className="demo-split" ref={splitRef}>
        <aside className="demo-list" style={{ width: listWidth }} aria-label="Stops">
          {stops.map((s) => (
            <button
              key={s.id}
              type="button"
              aria-pressed={s.id === selectedId}
              style={{ '--p': s.paint } as CSSProperties}
              onClick={() => setSelectedId(s.id)}
            >
              {s.n ?? '–'} {s.title} {s.state !== 'placed' ? `(${s.state})` : ''}
            </button>
          ))}
        </aside>
        <div
          className="demo-divider"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize the list and the map"
          tabIndex={0}
          data-testid="divider"
          onPointerDown={startDrag}
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft') setListWidth((w) => Math.max(160, w - 16));
            if (e.key === 'ArrowRight') setListWidth((w) => w + 16);
          }}
        />
        <main className="demo-map">
          <TripMap
            className="demo-tripmap"
            stops={stops}
            lines={lines}
            selectedId={selectedId}
            onSelect={(id) => {
              setSelectedId(id);
              setSelectCount((c) => c + 1);
            }}
            fitKey={fitKey}
            fallbackBounds={HOKKAIDO}
            padding={floating ? { left: 312 } : undefined}
            theme={theme}
            onMapClick={(ll) => setLastClick(`${ll.lat.toFixed(4)},${ll.lng.toFixed(4)}`)}
          />
          {floating ? <div className="demo-float">Floating panel (padding.left = 312)</div> : null}
        </main>
      </div>
    </div>
  );
}

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <Demo />
    </StrictMode>,
  );
}
