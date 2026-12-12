import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Clock3, Info, List, Pencil, Plus } from 'lucide-react';
import { buildDay, dateParts, datesInRange, nowInZone, ownerKey } from '@shared';
import type { DateStr, TripState } from '@shared';
import { useWidth } from '../lib/useSize.ts';
import { addEvent } from '../store/actions.ts';
import { useCanEdit } from '../store/live.ts';
import { useUi } from '../store/ui.ts';
import type { CalView } from '../store/ui.ts';
import { Capsule, IconButton, SectionHeading, Segmented } from '../ui/index.ts';
import { DayColumn } from './DayColumn.tsx';
import { useDrag } from './drag.ts';
import { dateSpan } from './format.ts';
import { usePan } from './pan.ts';
import { StayBands } from './StayBands.tsx';
import { TIME_GUTTER, TimeGrid } from './TimeGrid.tsx';
import { Tray } from './Tray.tsx';
import './plan.css';

/** A day column is never narrower than this; the number side by side follows from the width. */
const MIN_COL = 232;

/** The calendar's two views. The names are short enough for a phone; the icons carry them where there is no room. */
const VIEWS: { value: CalView; label: ReactNode; ariaLabel: string }[] = [
  {
    value: 'list',
    ariaLabel: 'List: each day in order',
    label: (
      <>
        <List className="size-3.5" aria-hidden />
        <span className="ml-1.5 hidden @[560px]:inline">List</span>
      </>
    ),
  },
  {
    value: 'time',
    ariaLabel: 'Timeline: each day by the clock',
    label: (
      <>
        <Clock3 className="size-3.5" aria-hidden />
        <span className="ml-1.5 hidden @[560px]:inline">Timeline</span>
      </>
    ),
  },
];

/** How many days fit, and which ones show. */
function useDayWindow(dates: DateStr[], width: number) {
  const daysShown = useUi((s) => s.daysShown);
  const windowStart = useUi((s) => s.windowStart);
  const fit = width > 0 ? Math.floor(width / MIN_COL) : 1;
  const count = Math.max(1, Math.min(dates.length, daysShown > 0 ? Math.min(daysShown, Math.max(1, fit)) : Math.min(7, fit)));
  const wanted = windowStart ? dates.indexOf(windowStart) : 0;
  const first = Math.max(0, Math.min(dates.length - count, wanted < 0 ? 0 : wanted));
  return { count, first, visible: dates.slice(first, first + count) };
}

export function PlanPane({ state, showsMap }: { state: TripState; showsMap: boolean }) {
  const { trip } = state;
  const dates = useMemo(() => datesInRange(trip.startDate, trip.endDate), [trip.startDate, trip.endDate]);
  const [ref, width] = useWidth<HTMLDivElement>();
  const calView = useUi((s) => s.calView);
  const timed = calView === 'time';
  // The timeline's column of hours takes its width before the days share out the rest.
  const { count, first, visible } = useDayWindow(dates, timed && width > 0 ? Math.max(1, width - TIME_GUTTER) : width);

  const day = useUi((s) => s.day);
  const selectedId = useUi((s) => s.selectedId);
  const clock = useUi((s) => s.clock);
  const autoTravel = useUi((s) => s.autoTravel);
  // The stretch whose transport panel is open, as a string so the day columns stay memoised.
  const openTransport = useUi((s) => (s.panel?.kind === 'transport' ? ownerKey(s.panel.owner) : null));
  const setDay = useUi((s) => s.setDay);
  const setWindowStart = useUi((s) => s.setWindowStart);
  const setPrefs = useUi((s) => s.setPrefs);
  const openPanel = useUi((s) => s.openPanel);
  const dragging = useDrag((s) => s.item !== null);
  const canEdit = useCanEdit();
  const today = nowInZone(trip.tz).date;

  // The day on the map is always on screen: when it changes to one outside the window, the window follows.
  useEffect(() => {
    if (!day) return;
    const at = dates.indexOf(day);
    if (at < 0) return;
    if (at < first) setWindowStart(dates[at]!);
    else if (at >= first + count) setWindowStart(dates[Math.max(0, at - count + 1)]!);
  }, [day, dates, first, count, setWindowStart]);

  /** Moves the window to start at a day, by its index. */
  const settle = (at: number) => {
    const to = Math.max(0, Math.min(dates.length - count, at));
    setWindowStart(dates[to]!);
    // Keep the day on the map inside the window, so paging the plan pages the map too.
    if (day) {
      const on = dates.indexOf(day);
      if (on < to) setDay(dates[to]!);
      else if (on >= to + count) setDay(dates[to + count - 1]!);
    }
  };
  // The plan slides between days (pan.ts). While it does, the days coming into view are drawn too.
  const scroller = useRef<HTMLDivElement>(null);
  const pan = usePan(scroller, { first, count, total: dates.length, width, onSettle: settle });
  const { before, after, step } = pan;
  const shown = useMemo(() => dates.slice(first - before, first + count + after), [dates, first, count, before, after]);

  // Left and right move a day, from anywhere in the plan and when nothing has the focus.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const root = ref.current;
      if (!root || root.getClientRects().length === 0) return;
      const at = document.activeElement;
      if (at instanceof HTMLElement && at !== document.body) {
        if (!root.contains(at)) return;
        // Where the arrows already mean something: text being typed, and a control that steps with them.
        if (at.matches('input, textarea, select, [contenteditable="true"]') || at.closest('[role="tablist"], [role="radiogroup"], [role="slider"], [role="menu"], [role="listbox"]')) return;
      }
      e.preventDefault();
      step(e.key === 'ArrowRight' ? 1 : -1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ref, step]);

  // How tall the day headings are, for what stays in sight just under them (the timeline's
  // "Any time" row, plan.css); and how tall all that stays pinned is, so that a block the
  // keyboard moves to is scrolled clear of it (--plan-pin-h, also plan.css).
  const head = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = head.current;
    const box = scroller.current;
    if (!el || !box) return;
    const shelf = timed ? box.querySelector<HTMLElement>('.tg-shelf-name') : null;
    const set = () => {
      box.style.setProperty('--plan-head-h', `${el.offsetHeight}px`);
      box.style.setProperty('--plan-pin-h', `${el.offsetHeight + (shelf?.offsetHeight ?? 0)}px`);
    };
    set();
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(set);
    watch.observe(el);
    if (shelf) watch.observe(shelf);
    return () => watch.disconnect();
  }, [timed]);

  const views = useMemo(() => shown.map((date) => buildDay(state, date)), [state, shown]);
  const stays = useMemo(() => Object.values(state.stays), [state.stays]);

  const col = pan.colW !== null ? `${pan.colW}px` : 'minmax(0, 1fr)';
  const columns = { gridTemplateColumns: `repeat(${shown.length}, ${col})` };
  const headColumns = timed ? { gridTemplateColumns: `${TIME_GUTTER}px repeat(${shown.length}, ${col})` } : columns;

  return (
    <div ref={ref} className="@container flex h-full min-w-0 flex-col bg-card">
      <div className="no-print flex h-12 shrink-0 items-center gap-3 border-b border-rule px-3">
        <SectionHeading as="h2" className="!my-0 shrink-0 @max-[460px]:sr-only">
          Plan
        </SectionHeading>
        <span className="hidden shrink-0 text-[13px] text-text-2 @[420px]:inline">{dateSpan(trip.startDate, trip.endDate)}</span>

        {dates.length <= 31 && (
          <div className="hidden min-w-0 items-center gap-[3px] @[640px]:flex" role="group" aria-label="Jump to a day">
            {dates.map((date, i) => {
              const inWindow = i >= first && i < first + count;
              const p = dateParts(date);
              return (
                <button
                  key={date}
                  type="button"
                  className={`h-3 w-2 shrink-0 border ${
                    date === day
                      ? 'border-signal-ink bg-signal'
                      : inWindow
                        ? 'border-ink bg-ink'
                        : 'border-rule-strong bg-transparent hover:border-ink'
                  }`}
                  aria-label={`${p.weekday}, ${p.month} ${p.day}`}
                  aria-current={date === day ? 'date' : undefined}
                  title={`${p.weekday}, ${p.month} ${p.day}`}
                  onClick={() => {
                    setDay(date);
                    if (!inWindow) setWindowStart(dates[Math.max(0, Math.min(dates.length - count, i - Math.floor(count / 2)))]!);
                  }}
                />
              );
            })}
          </div>
        )}

        <div className="ml-auto flex shrink-0 items-center gap-2">
          <Segmented label="Calendar view" variant="latch" options={VIEWS} value={calView} onChange={(value) => setPrefs({ calView: value })} className="mr-1" />
          <IconButton label="Earlier days" disabled={first === 0} onClick={() => step(-1)}>
            <ChevronLeft aria-hidden />
          </IconButton>
          <IconButton label="Later days" disabled={first + count >= dates.length} onClick={() => step(1)}>
            <ChevronRight aria-hidden />
          </IconButton>
          {canEdit && (
            <Capsule
              variant="primary"
              icon={<Plus aria-hidden />}
              onClick={() => addEvent({ date: day && dates.includes(day) ? day : visible[0]! })}
            >
              Add event
            </Capsule>
          )}
        </div>
      </div>

      <div
        ref={scroller}
        className="scroll-thin min-h-0 flex-1 touch-pan-y overflow-x-hidden overflow-y-auto"
        data-drag-scroll
        data-panning={pan.colW !== null ? '' : undefined}
        style={pan.colW !== null ? ({ '--pan-base': `${-before * pan.colW}px` } as CSSProperties) : undefined}
        onPointerDown={pan.onPointerDown}
      >
        <div ref={head} className="sticky top-0 z-10" data-pinned>
          <div className="grid border-b border-rule-strong bg-sunken" style={headColumns}>
            {/* Over the days as they slide past, like the hours under it. */}
            {timed && <div className="relative z-[2] border-r border-rule bg-sunken" aria-hidden />}
            {shown.map((date, i) => {
              const p = dateParts(date);
              const on = date === day;
              const label = state.days[date]?.label ?? '';
              return (
                <div
                  key={date}
                  data-drop-day={date}
                  className={`pan group/day relative flex min-w-0 border-r border-rule last:border-r-0 ${on ? 'on-strip bg-strip text-on-strip' : ''}`}
                >
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 flex-col items-start gap-0.5 px-3 py-2 text-left"
                    aria-pressed={on}
                    aria-label={`${p.weekday}, ${p.month} ${p.day}${label ? `, ${label}` : ''}${views[i]!.count ? `, ${views[i]!.count} planned` : ''}`}
                    onClick={() => setDay(date)}
                  >
                    <span className="flex w-full items-center gap-2">
                      <span className="font-display text-[18px] leading-tight font-medium whitespace-nowrap">
                        {p.weekday} {p.day}
                      </span>
                      {date === today && (
                        <span className="tag" data-kind={on ? 'solid' : undefined}>
                          Today
                        </span>
                      )}
                      {on && showsMap && (
                        <span className="tag ml-auto" data-kind="solid">
                          On map
                        </span>
                      )}
                    </span>
                    <span className={`w-full truncate text-[11.5px] ${on ? 'text-on-strip-2' : 'text-text-2'}`}>
                      {label || (p.day === 1 || i === before ? `${p.month} ${p.year}` : ' ')}
                    </span>
                  </button>
                  <IconButton
                    // The day's menu is where it is edited, or, on a trip that may only be looked at, read.
                    label={`${canEdit ? 'Edit' : 'About'} ${p.weekday} ${p.day}`}
                    small
                    tone={on ? 'strip' : 'quiet'}
                    className={`absolute right-2 bottom-1.5 opacity-0 group-focus-within/day:opacity-100 group-hover/day:opacity-100 pointer-coarse:opacity-100 ${on ? 'bg-strip' : 'bg-sunken'}`}
                    onClick={() => openPanel({ kind: 'day', date })}
                  >
                    {canEdit ? <Pencil aria-hidden /> : <Info aria-hidden />}
                  </IconButton>
                </div>
              );
            })}
          </div>
          <StayBands stays={stays} dates={shown} inset={timed ? TIME_GUTTER : 0} column={col} />
        </div>

        {timed ? (
          <TimeGrid state={state} views={views} column={col} selectedId={selectedId} clock={clock} travel={autoTravel} openTransport={openTransport} dragging={dragging} />
        ) : (
          <div className="pan grid min-h-[calc(100%-5rem)]" style={columns}>
            {views.map((view) => (
              <DayColumn
                key={view.date}
                view={view}
                notes={state.days[view.date]?.notes ?? ''}
                categories={trip.categories}
                places={state.places}
                usesParts={trip.usesParts && trip.parts.length > 0}
                selectedId={selectedId}
                clock={clock}
                dragging={dragging}
                tz={trip.tz}
                travel={autoTravel}
                openTransport={openTransport}
              />
            ))}
          </div>
        )}
      </div>

      <Tray state={state} />
    </div>
  );
}
