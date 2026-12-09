import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type JSX, type KeyboardEvent } from 'react';
import { MapPin, Plus, RotateCw, Search } from 'lucide-react';
import { distanceKm, formatKm } from '@shared';
import { looksLikeUrl } from '../panels/settings/parse.ts';
import { ExitGhost, LoadingBar, SearchField } from '../ui/index.ts';
import {
  coordsText,
  gsiAddress,
  hitFromText,
  isAbortError,
  isShortMapsLink,
  looksLikeJapaneseAddress,
  mergeHits,
  nameFromMapsLink,
  nominatim,
  photon,
  type PlaceHit,
  type PlaceSearch,
} from './search.ts';
import { hasJapanese } from './text.ts';

type Source = 'photon' | 'nominatim' | 'gsi';
const SOURCES: Source[] = ['photon', 'nominatim', 'gsi'];
const PROVIDERS: Record<Source, PlaceSearch> = { photon, nominatim, gsi: gsiAddress };
const LIMIT: Record<Source, number> = { photon: 8, nominatim: 8, gsi: 5 };
const MIN_CHARS = 2;
const DEBOUNCE_MS = 300;
const GAP = 4;
const EDGE = 8;
const MAX_H = 420;
const MIN_H = 160;

/** What the field's text is. */
type Reading =
  | { kind: 'none' }
  /** Coordinates, or a link holding them. */
  | { kind: 'pin'; hit: PlaceHit }
  | { kind: 'short-link' }
  /** A link with neither coordinates nor a place name. */
  | { kind: 'bad-link' }
  /** Words to search: typed, or the place name in a link without coordinates. */
  | { kind: 'query'; q: string; fromLink: boolean };

function read(text: string): Reading {
  const s = text.trim();
  if (!s) return { kind: 'none' };
  if (isShortMapsLink(s)) return { kind: 'short-link' };
  const hit = hitFromText(s);
  if (hit) return { kind: 'pin', hit };
  if (looksLikeUrl(s)) {
    const name = nameFromMapsLink(s);
    return name ? { kind: 'query', q: name, fromLink: true } : { kind: 'bad-link' };
  }
  return [...s].length < MIN_CHARS ? { kind: 'none' } : { kind: 'query', q: s, fromLink: false };
}

interface Load {
  status: 'loading' | 'done' | 'error';
  hits: PlaceHit[];
}
/** What each service answered for one query near one area, and what was showing before it (kept while loading). */
interface Results {
  q: string;
  area: string;
  loads: Partial<Record<Source, Load>>;
  stale: PlaceHit[];
}

/** The area a search leans towards, as the services are told it (search.ts rounds it to 0.01°). Another area is another search. */
function areaOf(near: { lat: number; lng: number } | null): string {
  return near ? `${Math.round(near.lat * 100) / 100},${Math.round(near.lng * 100) / 100}` : '';
}

const isLoading = (r: Results) => SOURCES.some((s) => r.loads[s]?.status === 'loading');

/** The merged answers; while the first answer is still out, what was showing before. */
function shownHits(r: Results | null): PlaceHit[] {
  if (!r) return [];
  const hits = mergeHits(SOURCES.map((s) => r.loads[s]?.hits ?? []));
  return hits.length === 0 && isLoading(r) ? r.stale : hits;
}

type Row = { key: string; kind: 'hit'; hit: PlaceHit } | { key: 'retry'; kind: 'retry'; text: string } | { key: 'more'; kind: 'more' } | { key: 'add'; kind: 'add'; name: string };

/**
 * Place search over the map: the search field (with its `/` hotkey) opening a list of places.
 * Typing two or more characters asks Photon after a 300 ms pause; Enter with nothing highlighted,
 * or the "Search more" row, adds Nominatim (and GSI for a Japanese street address). Pasted
 * coordinates or a Google Maps link show a pin row first. The list always ends with "Search more"
 * (until asked) and "Add … without a position" (with `onAddByName`).
 *
 * An ARIA combobox: focus stays in the field; arrows move through the rows (wrapping), Enter
 * picks, Escape closes and keeps the text, a second Escape clears it. Hover highlights too, and the
 * highlighted place goes to `onPreview`. The list hangs under the field, exactly as wide, an opaque
 * card with its own scroll, sized to the space left in the window.
 */
export function PlaceSearchBox({
  near,
  onPick,
  onPreview,
  onAddByName,
  placeholder = 'Search places, or paste a Google Maps link',
  className = '',
}: {
  /** Where to bias results: the area the map is showing. */
  near: { lat: number; lng: number } | null;
  /** What the empty field says, when the host has something more exact to say than the usual. */
  placeholder?: string;
  /** The person chose a result. */
  onPick: (hit: PlaceHit) => void;
  /** The result under the pointer or the arrow keys, so the host can show it on the map. Null when none. */
  onPreview?: (hit: PlaceHit | null) => void;
  /** "Add <text> without a position": the host creates the place and lets the person pin it. */
  onAddByName?: (name: string) => void;
  className?: string;
}): JSX.Element {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [results, setResults] = useState<Results | null>(null);
  const [maxH, setMaxH] = useState(MAX_H);
  const uid = useId();
  const listId = `${uid}-list`;
  const optionId = (i: number) => `${uid}-o${i}`;
  const box = useRef<HTMLDivElement>(null);
  const nearRef = useRef(near);
  const previewRef = useRef(onPreview);
  useEffect(() => {
    nearRef.current = near;
    previewRef.current = onPreview;
  });

  // In-flight requests, one per service, all for `activeQ` (the query and its area).
  const ctl = useRef<Partial<Record<Source, AbortController>>>({});
  const activeQ = useRef<string | null>(null);
  /** The last query Photon was asked, and near where, so the pause timer and Enter don't both ask. */
  const photonQ = useRef<string | null>(null);
  const abortAll = useCallback(() => {
    for (const c of Object.values(ctl.current)) c?.abort();
    ctl.current = {};
  }, []);

  const run = useCallback(
    (source: Source, q: string) => {
      const area = areaOf(nearRef.current);
      const asked = `${area}|${q}`;
      if (activeQ.current !== asked) {
        abortAll();
        activeQ.current = asked;
      }
      if (source === 'photon') photonQ.current = asked;
      ctl.current[source]?.abort();
      const c = new AbortController();
      ctl.current[source] = c;
      const same = (r: Results | null): r is Results => r?.q === q && r.area === area;
      setResults((prev) => {
        const base: Results = same(prev) ? prev : { q, area, loads: {}, stale: shownHits(prev) };
        return { ...base, loads: { ...base.loads, [source]: { status: 'loading', hits: base.loads[source]?.hits ?? [] } } };
      });
      const settle = (load: Load) => {
        if (c.signal.aborted) return;
        if (ctl.current[source] === c) delete ctl.current[source];
        setResults((prev) => (same(prev) ? { ...prev, loads: { ...prev.loads, [source]: load } } : prev));
      };
      PROVIDERS[source].search(q, { near: nearRef.current, signal: c.signal, limit: LIMIT[source] }).then(
        (hits) => settle({ status: 'done', hits }),
        (e: unknown) => {
          if (!isAbortError(e)) settle({ status: 'error', hits: [] });
        },
      );
    },
    [abortAll],
  );

  const reading = useMemo(() => read(text), [text]);
  const q = reading.kind === 'query' ? reading.q : null;
  const area = areaOf(near);

  // Photon, 300 ms after the last change, to the query or to the area it leans towards ("Search
  // near here" with words already in the box). Leaving the query behind cancels everything for it.
  useEffect(() => {
    if (q === null) {
      abortAll();
      activeQ.current = null;
      photonQ.current = null;
      setResults(null);
      return;
    }
    const t = setTimeout(() => {
      if (photonQ.current !== `${area}|${q}`) run('photon', q);
    }, DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [q, area, run, abortAll]);
  useEffect(() => abortAll, [abortAll]);

  const current = results && q !== null && results.q === q && results.area === area ? results : null;
  const loading = q !== null && (!current || isLoading(current));
  const failed = !!current && SOURCES.some((s) => current.loads[s]?.status === 'error');
  const askedMore = !!current?.loads.nominatim;

  const baseHits = useMemo(
    () => (reading.kind === 'pin' ? [reading.hit] : q === null ? [] : shownHits(current ?? results)),
    [reading, q, current, results],
  );
  const hits = useMemo(() => baseHits.map((h) => ({ ...h, km: near ? distanceKm(near, h) : null })), [baseHits, near?.lat, near?.lng]);

  const rows: Row[] = [];
  // Photon's rows still showing means only the further search failed.
  const failText = current?.loads.photon?.status === 'error' ? "Search couldn't be reached." : "More results couldn't be reached.";
  if (failed) rows.push({ key: 'retry', kind: 'retry', text: failText });
  for (const h of hits) rows.push({ key: `hit:${h.id}`, kind: 'hit', hit: h });
  if (q !== null && !askedMore) rows.push({ key: 'more', kind: 'more' });
  if (q !== null && onAddByName) rows.push({ key: 'add', kind: 'add', name: q });

  const visible = open && reading.kind !== 'none';
  const activeIndex = visible ? rows.findIndex((r) => r.key === activeKey) : -1;
  const activeRow = activeIndex >= 0 ? rows[activeIndex] : undefined;
  const nothing = !!current && !loading && !failed && hits.length === 0;
  const note = messageText(reading, loading && hits.length === 0 && !failed, nothing, askedMore, !!onAddByName);
  const noted = !!note || (reading.kind === 'query' && reading.fromLink);

  // The highlighted place goes to the host, once per change.
  const previewHit = activeRow?.kind === 'hit' ? activeRow.hit : null;
  const previewId = previewHit?.id ?? null;
  const lastPreview = useRef<string | null>(null);
  useEffect(() => {
    if (lastPreview.current === previewId) return;
    lastPreview.current = previewId;
    previewRef.current?.(previewHit);
    // Only a different place is news; the same place with a new distance is not.
  }, [previewId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(
    () => () => {
      if (lastPreview.current !== null) previewRef.current?.(null);
    },
    [],
  );

  // Fit the list in the space under the field (the visual viewport, so a phone keyboard counts).
  useLayoutEffect(() => {
    if (!visible) return;
    const fit = () => {
      const r = box.current?.getBoundingClientRect();
      if (!r) return;
      const vh = window.visualViewport?.height ?? window.innerHeight;
      setMaxH(Math.round(Math.max(MIN_H, Math.min(MAX_H, vh - r.bottom - GAP - EDGE))));
    };
    fit();
    window.addEventListener('resize', fit);
    window.visualViewport?.addEventListener('resize', fit);
    return () => {
      window.removeEventListener('resize', fit);
      window.visualViewport?.removeEventListener('resize', fit);
    };
  }, [visible]);

  // Keep the highlighted row in view.
  useLayoutEffect(() => {
    if (activeIndex < 0) return;
    document.getElementById(optionId(activeIndex))?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  const close = () => {
    setOpen(false);
    setActiveKey(null);
  };
  const clear = () => {
    setText('');
    setActiveKey(null);
  };
  const change = (v: string) => {
    setText(v);
    setOpen(true);
    const r = read(v);
    // A pasted position is highlighted at once, so the map can show it.
    setActiveKey(r.kind === 'pin' ? `hit:${r.hit.id}` : null);
  };
  const pick = (hit: PlaceHit) => {
    onPick(hit);
    clear();
    close();
  };
  const searchMore = () => {
    if (q === null) return;
    // Enter before the pause is over asks Photon now too.
    if (photonQ.current !== `${area}|${q}`) run('photon', q);
    run('nominatim', q);
    if (looksLikeJapaneseAddress(q)) run('gsi', q);
    setOpen(true);
  };
  const retry = () => {
    if (!current || q === null) return;
    for (const s of SOURCES) if (current.loads[s]?.status === 'error') run(s, q);
  };
  const activate = (row: Row) => {
    if (row.kind === 'hit') pick(row.hit);
    else if (row.kind === 'retry') retry();
    else if (row.kind === 'more') searchMore();
    else {
      onAddByName?.(row.name);
      clear();
      close();
    }
  };

  const onKeyDownCapture = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Escape' || e.nativeEvent.isComposing) return;
    // Handled here, before the field's own Escape (which clears), and kept from panels behind.
    if (visible) {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (text) {
      e.preventDefault();
      e.stopPropagation();
      clear();
    }
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // Enter and the arrows belong to the input method while it composes (Japanese input).
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    const n = rows.length;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!visible) {
        setOpen(true);
        return;
      }
      if (n === 0) return;
      const next = e.key === 'ArrowDown' ? (activeIndex + 1) % n : activeIndex <= 0 ? n - 1 : activeIndex - 1;
      setActiveKey(rows[next]!.key);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (activeRow) activate(activeRow);
      else if (reading.kind === 'pin' && hits[0]) pick(hits[0]);
      else if (q !== null && !askedMore) searchMore();
      else setOpen(true);
    } else if (e.key === 'Tab') {
      close();
    }
  };

  const status = !visible
    ? ''
    : reading.kind === 'short-link' || reading.kind === 'bad-link'
      ? message(reading.kind)
      : failed
        ? failText
        : loading && hits.length === 0
          ? 'Searching'
          : nothing
            ? 'Nothing found.'
            : hits.length === 1
              ? '1 place'
              : `${hits.length} places`;

  return (
    <div
      ref={box}
      className={`relative ${className}`}
      onBlur={(e) => {
        if (!box.current?.contains(e.relatedTarget as Node | null)) close();
      }}
    >
      <SearchField
        label="Search places"
        placeholder={placeholder}
        value={text}
        onChange={change}
        hotkey
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={visible && rows.length > 0}
        aria-controls={visible && rows.length > 0 ? listId : undefined}
        aria-activedescendant={activeIndex >= 0 ? optionId(activeIndex) : undefined}
        enterKeyHint="search"
        onFocus={() => text.trim() && setOpen(true)}
        onClick={() => setOpen(true)}
        onKeyDownCapture={onKeyDownCapture}
        onKeyDown={onKeyDown}
      />
      <p className="sr-only" role="status" aria-live="polite">
        {status}
      </p>
      <ExitGhost id={visible ? 'open' : null} layerClassName="pointer-events-none absolute inset-0 z-10">
        {visible && (
          <div
            data-exit="fade"
            className="fade-in absolute inset-x-0 top-full z-10 mt-1 flex flex-col overflow-hidden border border-rule-strong bg-card text-ink shadow-[var(--float-shadow)]"
            style={{ maxHeight: maxH }}
            // Keep focus in the field while the pointer picks; links still take it.
            onPointerDown={(e) => {
              if (!(e.target as Element).closest('a')) e.preventDefault();
            }}
          >
            {loading && hits.length > 0 && <LoadingBar label={null} className="pointer-events-none absolute inset-x-0 top-0 z-10" />}
            <div className="scroll-thin min-h-0 flex-1 overflow-y-auto overscroll-contain">
              {loading && hits.length === 0 && !failed && <LoadingBar label={null} />}
              <Message reading={reading} text={note} />
              {rows.length > 0 && (
                <div id={listId} role="listbox" aria-label="Places" onPointerLeave={() => setActiveKey(null)}>
                  {rows.map((row, i) => (
                    <RowView
                      key={row.key}
                      id={optionId(i)}
                      row={row}
                      active={i === activeIndex}
                      ruled={i > 0 || noted}
                      enterHint={row.kind === 'more' && activeIndex < 0}
                      onHover={() => row.key !== activeKey && setActiveKey(row.key)}
                      onChoose={() => activate(row)}
                    />
                  ))}
                </div>
              )}
            </div>
            <p className="type-meta shrink-0 border-t border-rule px-3 py-1.5 text-text-2">
              Search uses OpenStreetMap data, ©{' '}
              <a className="link text-text-2" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
                OpenStreetMap contributors
              </a>
              .
              {hits.some((h) => h.source === 'gsi') && (
                <>
                  {' '}
                  Addresses from{' '}
                  <a className="link text-text-2" href="https://maps.gsi.go.jp/" target="_blank" rel="noreferrer">
                    GSI Japan
                  </a>
                  .
                </>
              )}
            </p>
          </div>
        )}
      </ExitGhost>
    </div>
  );
}

function message(kind: 'short-link' | 'bad-link'): string {
  return kind === 'short-link'
    ? "Short links can't be read here. Open the link, then paste the long address from the address bar."
    : 'This link holds no coordinates. Open it, then paste the long address from the address bar.';
}

/** The one line above the rows: why a link can't be used, that a search is running, or that nothing was found. */
function messageText(reading: Reading, loading: boolean, nothing: boolean, askedMore: boolean, addable: boolean): string {
  if (reading.kind === 'short-link' || reading.kind === 'bad-link') return message(reading.kind);
  if (loading) return 'Searching …';
  if (!nothing) return '';
  if (!askedMore) return 'No quick matches. Search more, or paste a Google Maps link or coordinates.';
  return addable ? 'Nothing found. Paste a Google Maps link or coordinates, or add it by name and click the map.' : 'Nothing found. Paste a Google Maps link or coordinates instead.';
}

function Message({ reading, text }: { reading: Reading; text: string }) {
  const fromLink = reading.kind === 'query' && reading.fromLink;
  if (!text && !fromLink) return null;
  return (
    <>
      {fromLink && <p className="type-meta px-3 pt-2 pb-1 text-text-2 [overflow-wrap:anywhere]">The link holds no coordinates. Places named "{reading.q}":</p>}
      {text && <p className="px-3 py-2.5 text-[13px] text-text-2 [overflow-wrap:anywhere]">{text}</p>}
    </>
  );
}

const ROW = 'flex w-full min-w-0 cursor-default items-center gap-2 px-3 text-left transition-colors min-h-11 lg:pointer-fine:min-h-8';
const ACTIVE = 'bg-[color-mix(in_oklab,var(--ink)_8%,var(--card))] shadow-[inset_3px_0_0_var(--ink)]';

function RowView({
  id,
  row,
  active,
  ruled,
  enterHint,
  onHover,
  onChoose,
}: {
  id: string;
  row: Row;
  active: boolean;
  /** Something sits above it: the fixed rows then draw a rule. */
  ruled: boolean;
  enterHint: boolean;
  onHover: () => void;
  onChoose: () => void;
}) {
  const common = { id, role: 'option' as const, 'aria-selected': active, onPointerMove: onHover, onClick: onChoose };
  // The fixed rows sit under a rule, apart from the places.
  const rule = ruled && (row.kind === 'more' || row.kind === 'add') ? 'border-t border-rule' : '';

  if (row.kind === 'retry') {
    return (
      <div
        {...common}
        className={`${ROW} justify-between border-l-[3px] border-danger py-1.5 pl-[9px] text-[13px] ${
          active ? 'bg-[color-mix(in_oklab,var(--danger)_20%,var(--card))]' : 'bg-danger-wash'
        }`}
      >
        <span className="min-w-0">{row.text}</span>
        <span className={`inline-flex shrink-0 items-center gap-1 font-semibold underline-offset-2 ${active ? 'underline' : ''}`}>
          <RotateCw className="size-3.5" aria-hidden />
          Try again
        </span>
      </div>
    );
  }
  if (row.kind === 'more' || row.kind === 'add') {
    return (
      <div {...common} className={`${ROW} ${rule} text-[13px] ${active ? ACTIVE : ''}`}>
        {row.kind === 'more' ? <Search className="size-3.5 shrink-0 text-text-2" aria-hidden /> : <Plus className="size-3.5 shrink-0 text-text-2" aria-hidden />}
        {row.kind === 'more' ? (
          <>
            <span className="min-w-0 flex-1 truncate">Search more</span>
            {enterHint && (
              <span className="type-meta shrink-0 text-text-2 [@media(hover:none)]:hidden" aria-hidden>
                Enter
              </span>
            )}
          </>
        ) : (
          // Wraps rather than cutting the name: it is what will be added.
          <span className="line-clamp-2 min-w-0 flex-1 py-1.5 [overflow-wrap:anywhere]">Add "{row.name}" without a position</span>
        )}
      </div>
    );
  }

  const h = row.hit;
  const pin = h.source === 'coords' || h.source === 'link';
  const pinLabel = `Pin at ${coordsText(h.lat, h.lng)}`;
  const named = pin && h.name !== coordsText(h.lat, h.lng);
  const title = pin && !named ? pinLabel : h.name;
  const detail = pin && named ? pinLabel : h.detail;
  return (
    <div {...common} className={`${ROW} py-1.5 ${active ? ACTIVE : ''}`}>
      {pin && <MapPin className="size-3.5 shrink-0 self-start mt-[3px] text-ink" aria-hidden />}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-baseline gap-2">
          <span className="min-w-0 truncate text-[13px] font-semibold" lang={hasJapanese(title) ? 'ja' : undefined}>
            {title}
          </span>
          {h.nameLocal && (
            <span className="min-w-0 shrink-[3] truncate text-[13px] text-text-2" lang={hasJapanese(h.nameLocal) ? 'ja' : undefined}>
              {h.nameLocal}
            </span>
          )}
          {h.km !== null && Number.isFinite(h.km) && <span className="type-meta tnum ml-auto shrink-0 pl-1 text-text-2">{formatKm(h.km)}</span>}
        </span>
        {detail && (
          <span className="type-meta truncate text-text-2" lang={hasJapanese(detail) && !/[a-z]/i.test(detail) ? 'ja' : undefined}>
            {detail}
          </span>
        )}
      </span>
    </div>
  );
}
