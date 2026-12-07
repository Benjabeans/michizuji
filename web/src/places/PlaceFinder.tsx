import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Plus, Search, X } from 'lucide-react';
import { formatKm } from '@shared';
import type { Id, Place } from '@shared';
import { matchPlaces } from '../panels/event/parse.ts';
import { reducedMotion } from '../ui/index.ts';
import { sameSpot } from './pick.ts';
import { isAbortError, photon, type PlaceHit } from './search.ts';
import { hasJapanese } from './text.ts';

/** What was chosen: one of the trip's places, a place found on the map, or just the words typed. */
export type FinderPick = { kind: 'place'; place: Place } | { kind: 'hit'; hit: PlaceHit } | { kind: 'text' };

type Row = { key: string; pick: FinderPick };

const EDGE = 8;
const GAP = 4;
const MAX_H = 340;
const MIN_W = 280;
const MIN_CHARS = 2;
const DEBOUNCE_MS = 300;
const MAP_LIMIT = 6;

/**
 * Finds a place by typing: an editable combobox whose list holds the trip's own places that
 * match ("Your places"), places found on the map ("On the map", asked of Photon after a short
 * pause, with only the typed words and a rounded bias point), and a last row for going on with
 * just the words. Arrows move, Enter picks, Escape closes. The row Enter would pick is one of
 * the trip's own places or the last row, never a map result: those arrive late, and must not
 * slide under a key that is already on its way down. The list is the app's dark menu, fixed in
 * a portal so a scrolling panel or a narrow day doesn't clip it.
 */
export function PlaceFinder({
  id,
  label,
  listLabel = 'Places',
  places,
  near,
  value = null,
  placeholder,
  lead,
  autoFocus = false,
  openOnFocus = false,
  stay = false,
  queryOf = (text) => text.trim(),
  textRow,
  onPick,
  onLeave,
  onEscape,
  onClear,
  clearLabel = 'Clear',
  className = '',
}: {
  /** The input's id, for a <label htmlFor>. */
  id: string;
  /** The input's accessible name, when no <label> points at it. */
  label?: string;
  listLabel?: string;
  places: Record<Id, Place>;
  /** Where to bias map results. Null asks without a bias. */
  near: { lat: number; lng: number } | null;
  /** The place chosen now: its name fills the field while nothing is being typed. */
  value?: Id | null;
  placeholder?: string;
  /** A cell at the left of the field, in place of the search icon. */
  lead?: ReactNode;
  autoFocus?: boolean;
  /** Open the list as soon as the field is clicked, before anything is typed. */
  openOnFocus?: boolean;
  /** After a pick, empty the field and stay in it, ready for the next one. */
  stay?: boolean;
  /** The part of the typed text to look for (the rest may be a time). */
  queryOf?: (text: string) => string;
  /** What the last row says for this text, or null to leave the row out. */
  textRow?: (text: string) => string | null;
  onPick: (pick: FinderPick, text: string) => void;
  /** Focus left the field with this text in it (after any pick). Null when nothing was typed. */
  onLeave?: (text: string | null) => void;
  /** Escape with the list closed. */
  onEscape?: () => void;
  /** Shows a clear button while there is a `value`. */
  onClear?: () => void;
  clearLabel?: string;
  className?: string;
}) {
  const all = useMemo(() => Object.values(places), [places]);
  const current = value ? places[value] : undefined;
  const [text, setText] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [found, setFound] = useState<{ q: string; hits: PlaceHit[]; status: 'loading' | 'done' | 'error' } | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number; width: number; maxHeight: number } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLSpanElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const nearRef = useRef(near);
  useEffect(() => {
    nearRef.current = near;
  });

  const typed = text ?? '';
  const q = queryOf(typed);

  // Ask the map once the typing pauses. Only the words and the rounded bias point leave the browser.
  useEffect(() => {
    if ([...q].length < MIN_CHARS) {
      setFound(null);
      return;
    }
    const ctl = new AbortController();
    const timer = setTimeout(() => {
      setFound((f) => ({ q, hits: f?.hits ?? [], status: 'loading' }));
      photon
        .search(q, { near: nearRef.current, signal: ctl.signal, limit: MAP_LIMIT })
        .then((hits) => setFound({ q, hits, status: 'done' }))
        .catch((err: unknown) => {
          if (!isAbortError(err)) setFound({ q, hits: [], status: 'error' });
        });
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      ctl.abort();
    };
  }, [q]);

  const own = useMemo(() => matchPlaces(all, q), [all, q]);
  const hits = useMemo(() => (found && q ? found.hits.filter((h) => !all.some((p) => sameSpot(p, h))) : []), [found, all, q]);
  const lastLabel = textRow ? textRow(typed) : null;

  const rows = useMemo<Row[]>(() => {
    const out: Row[] = own.map((place) => ({ key: `p:${place.id}`, pick: { kind: 'place', place } }));
    for (const hit of hits) out.push({ key: `h:${hit.id}`, pick: { kind: 'hit', hit } });
    if (lastLabel !== null) out.push({ key: 'text', pick: { kind: 'text' } });
    return out;
  }, [own, hits, lastLabel]);
  const active = rows.findIndex((r) => r.key === activeKey);
  const optionId = (i: number) => `${id}-o${i}`;
  /** The row Enter picks when no arrow has been pressed: the first of the trip's own places, else the last row. */
  const firstKey = (ownRows: readonly Place[], hasLast: boolean) => (ownRows[0] ? `p:${ownRows[0].id}` : hasLast ? 'text' : null);

  const show = (key: string | null) => {
    if (rows.length === 0) return;
    setActiveKey(key);
    setLeaving(false);
    setOpen(true);
  };
  /** `fade` false when the text is put back at the same moment: the list would redraw as it fades. */
  const close = (fade = true) => {
    if (open && fade && !reducedMotion()) setLeaving(true);
    setOpen(false);
    setActiveKey(null);
  };
  useEffect(() => {
    if (!leaving) return;
    const t = setTimeout(() => setLeaving(false), 120);
    return () => clearTimeout(t);
  }, [leaving]);

  const pick = (row: Row) => {
    onPick(row.pick, typed);
    setText(stay ? '' : null);
    close(false);
  };

  const move = (by: number) => {
    if (rows.length === 0) return;
    const at = active < 0 ? (by > 0 ? 0 : rows.length - 1) : (active + by + rows.length) % rows.length;
    setActiveKey(rows[at]!.key);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) show(current ? `p:${current.id}` : (rows[e.key === 'ArrowDown' ? 0 : rows.length - 1]?.key ?? null));
      else move(e.key === 'ArrowDown' ? 1 : -1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const row = open ? rows[active] : undefined;
      if (row) pick(row);
      else if (typed.trim() && lastLabel !== null) pick({ key: 'text', pick: { kind: 'text' } });
      else if (text === null || typed === '') onEscape?.();
    } else if (e.key === 'Escape') {
      if (!open && !onEscape) return;
      // Handled here, so the panel behind stays open.
      e.preventDefault();
      e.stopPropagation();
      if (open) {
        close(stay);
        if (!stay) setText(null);
      } else onEscape?.();
    } else if (e.key === 'Tab') {
      close();
    }
  };

  // Place the list under the field, or above it when there is more room there.
  const place = () => {
    const r = box.current?.getBoundingClientRect();
    const el = list.current;
    if (!r || !el) return;
    const vw = document.documentElement.clientWidth;
    const natural = Math.min(el.scrollHeight + 2, MAX_H);
    const below = window.innerHeight - r.bottom - GAP - EDGE;
    const above = r.top - GAP - EDGE;
    const down = below >= natural || below >= above;
    const maxHeight = Math.max(80, Math.min(MAX_H, down ? below : above));
    const width = Math.min(Math.max(r.width, MIN_W), vw - 2 * EDGE);
    const left = Math.round(Math.min(Math.max(EDGE, r.left), vw - EDGE - width));
    const top = Math.round(down ? r.bottom + GAP : r.top - GAP - Math.min(natural, maxHeight));
    setPos((p) => (p && p.left === left && p.top === top && p.width === width && p.maxHeight === maxHeight ? p : { left, top, width, maxHeight }));
  };
  useLayoutEffect(() => {
    if (open) place();
  });
  useEffect(() => {
    if (!open) return;
    const onScroll = (e: Event) => {
      if (!list.current?.contains(e.target as Node)) place();
    };
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', place);
    };
  });

  // Keep the active row in view.
  useLayoutEffect(() => {
    const el = open && active >= 0 ? document.getElementById(optionId(active)) : null;
    const scroller = list.current;
    if (!el || !scroller) return;
    if (el.offsetTop < scroller.scrollTop) scroller.scrollTop = el.offsetTop - 4;
    else if (el.offsetTop + el.offsetHeight > scroller.scrollTop + scroller.clientHeight) scroller.scrollTop = el.offsetTop + el.offsetHeight - scroller.clientHeight + 4;
  }, [open, active, pos !== null]);

  const ROW = 'flex min-h-11 min-w-0 cursor-default items-center gap-2 px-3 py-1 text-[13px] lg:min-h-8';
  const rowClass = (i: number, chosen: boolean) =>
    `${ROW} ${chosen ? 'on-signal' : i === active ? 'bg-strip-2 text-ink' : 'text-ink'} ${chosen && i === active ? 'outline-2 -outline-offset-2 outline-signal-ink' : ''}`;
  const option = (i: number, chosen = false) => ({
    id: optionId(i),
    role: 'option' as const,
    'aria-selected': chosen || i === active,
    onPointerMove: () => rows[i] && rows[i].key !== activeKey && setActiveKey(rows[i].key),
    onClick: () => rows[i] && pick(rows[i]),
    className: rowClass(i, chosen),
  });
  const GROUP = 'px-3 pt-2 pb-1 text-[10.5px] leading-[1.2] font-semibold tracking-[0.06em] text-text-2 uppercase';
  const searching = found?.status === 'loading' && hits.length === 0;

  return (
    <span ref={box} className={`search-field finder w-full min-w-0 ${className}`}>
      {lead ? (
        <span className="finder-lead" id={`${id}-lead`}>
          {lead}
        </span>
      ) : (
        <span className="search-field-icon" aria-hidden>
          <Search />
        </span>
      )}
      <input
        ref={input}
        id={id}
        type="text"
        role="combobox"
        aria-label={label}
        aria-describedby={lead ? `${id}-lead` : undefined}
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={open ? `${id}-list` : undefined}
        aria-activedescendant={open && active >= 0 ? optionId(active) : undefined}
        autoComplete="off"
        autoFocus={autoFocus}
        spellCheck={false}
        enterKeyHint="done"
        placeholder={placeholder}
        value={text ?? current?.name ?? ''}
        onChange={(e) => {
          const next = e.target.value;
          setText(next);
          const nq = queryOf(next);
          const nextOwn = matchPlaces(all, nq);
          const hasLast = textRow ? textRow(next) !== null : false;
          if (next.trim() || nextOwn.length > 0) {
            setLeaving(false);
            setOpen(true);
          }
          setActiveKey(nq ? firstKey(nextOwn, hasLast) : null);
        }}
        // The chosen place's name is there to be typed over.
        onFocus={(e) => current && text === null && e.currentTarget.select()}
        onClick={() => openOnFocus && !open && show(current ? `p:${current.id}` : null)}
        onKeyDown={onKeyDown}
        onBlur={() => {
          const left = text;
          setText(stay ? '' : null);
          close(false);
          onLeave?.(left);
        }}
      />
      {value && onClear && (
        <button
          type="button"
          className="search-field-clear"
          aria-label={clearLabel}
          title={clearLabel}
          // Keep focus where it is, so clearing isn't first read as leaving the field.
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => {
            onClear();
            setText(null);
            close(false);
            input.current?.focus();
          }}
        >
          <X aria-hidden />
        </button>
      )}
      {(open || leaving) &&
        createPortal(
          <div
            ref={list}
            id={`${id}-list`}
            role="listbox"
            aria-label={listLabel}
            aria-hidden={!open || undefined}
            inert={!open}
            className={`on-strip menu-panel scroll-thin fixed z-[100] overflow-y-auto overscroll-contain ${open ? 'fade-in' : 'fade-out'}`}
            style={pos ? { left: pos.left, top: pos.top, width: pos.width, maxHeight: pos.maxHeight } : { left: 0, top: 0, visibility: 'hidden' }}
            // Keep focus in the field while the pointer picks.
            onPointerDown={(e) => e.preventDefault()}
          >
            {own.length > 0 && (
              <div role="group" aria-label="Your places">
                <p className={GROUP} aria-hidden>
                  Your places
                </p>
                {own.map((p, i) => (
                  <div key={p.id} {...option(i, p.id === value)}>
                    <span className="min-w-0 truncate" lang={hasJapanese(p.name) ? 'ja' : undefined}>
                      {p.name || 'Unnamed place'}
                    </span>
                    {p.nameLocal && p.nameLocal !== p.name && (
                      <span className="min-w-0 shrink-[3] truncate text-text-2" lang={hasJapanese(p.nameLocal) ? 'ja' : undefined}>
                        {p.nameLocal}
                      </span>
                    )}
                    {(p.lat === null || p.lng === null) && <span className="ml-auto shrink-0 pl-1 text-[11.5px] text-text-2">not on the map</span>}
                  </div>
                ))}
              </div>
            )}
            {(hits.length > 0 || searching || found?.status === 'error') && (
              <div role="group" aria-label="On the map">
                <p className={GROUP} aria-hidden>
                  On the map
                </p>
                {hits.map((h, k) => {
                  const i = own.length + k;
                  return (
                    <div key={h.id} {...option(i)}>
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="flex min-w-0 items-baseline gap-2">
                          <span className="min-w-0 truncate" lang={hasJapanese(h.name) ? 'ja' : undefined}>
                            {h.name}
                          </span>
                          {h.nameLocal && (
                            <span className="min-w-0 shrink-[3] truncate text-text-2" lang={hasJapanese(h.nameLocal) ? 'ja' : undefined}>
                              {h.nameLocal}
                            </span>
                          )}
                          {h.km !== null && Number.isFinite(h.km) && <span className="tnum ml-auto shrink-0 pl-1 text-[11.5px] text-text-2">{formatKm(h.km)}</span>}
                        </span>
                        {h.detail && <span className="truncate text-[11.5px] leading-[1.35] text-text-2">{h.detail}</span>}
                      </span>
                    </div>
                  );
                })}
                {searching && <p className="px-3 py-1.5 text-[13px] text-text-2">Searching …</p>}
                {found?.status === 'error' && <p className="px-3 py-1.5 text-[13px] text-text-2">The map search isn't answering.</p>}
              </div>
            )}
            {lastLabel !== null && (
              <div {...option(rows.length - 1)} className={`${rowClass(rows.length - 1, false)} ${rows.length > 1 || searching ? 'mt-1 border-t border-rule' : ''}`}>
                <Plus className="size-3.5 shrink-0 text-text-2" aria-hidden />
                <span className="line-clamp-2 min-w-0 flex-1 [overflow-wrap:anywhere]">{lastLabel}</span>
              </div>
            )}
            {hits.length > 0 && (
              <p className="border-t border-rule px-3 py-1.5 text-[10.5px] leading-[1.35] text-text-2">
                Map results use OpenStreetMap data, ©{' '}
                <a className="link text-text-2" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" tabIndex={-1}>
                  OpenStreetMap contributors
                </a>
                .
              </p>
            )}
          </div>,
          document.body,
        )}
    </span>
  );
}
