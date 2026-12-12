/**
 * The timeline: the calendar's second view, the days side by side against the clock
 * (docs/plan.md §8, "The timeline"). Where each block goes is worked out in timeline.ts; this
 * draws it: a column of hours for the whole day (it scrolls, and opens at the morning), a row above the grid
 * for what has no time at all, and for each day its blocks, its transport in a compact form,
 * and a slot under the pointer that adds an event at that time.
 */
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { Plus } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { UNTITLED, faceFrom, formatTime, nowInZone, ownerKey, transportEnd } from '@shared';
import type { Category, Clock, DateStr, DayView, Id, Minutes, Place, TripEvent, TripState } from '@shared';
import { lastFoundEnd, travelNeed, useTravel } from '../routes/travel.ts';
import { addEvent } from '../store/actions.ts';
import { useCanEdit } from '../store/live.ts';
import { useUi } from '../store/ui.ts';
import { AddBox, lastCategory } from './AddBox.tsx';
import { EventRow } from './EventRow.tsx';
import { longDay } from './format.ts';
import { isResizing, resizeStart, useResize } from './resize.ts';
import { isDragging, pinnedBottom } from './drag.ts';
import { edgesOf, fitFor, gridRange, hourPxOf, layoutDay, openingHour, rowKey, slotMin, startAt, yOf, zoomBy } from './timeline.ts';
import type { GridItem, GridRange, GridRow, Span } from './timeline.ts';
import { LooseRow, TransportRow } from './TransportRow.tsx';
import type { TransportFit } from './TransportRow.tsx';

/** The column of hours down the left, wide enough for a part of the day's name. */
export const TIME_GUTTER = 68;

/** A transport block this tall has room for a second line. */
const TALL = 40;

/** "07:00" on a 24-hour clock, "7 am" on a 12-hour one. */
function hourLabel(min: Minutes, clock: Clock): string {
  if (clock === '24') return formatTime(min, clock);
  const h = Math.floor((min % 1440) / 60);
  return `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'am' : 'pm'}`;
}

/**
 * The clock times of each stretch's transport, in the order of the day's stretches: those
 * saved with it, or else those of the way found for it when the plan gives that a time to
 * leave or arrive. Null for transport with no clock times.
 */
function useHopSpans(view: DayView, tz: string, auto: boolean): (Span | null)[] {
  const keys = useMemo(
    () =>
      view.hops.map((hop) => {
        if (hop.transport || !auto) return null;
        const need = travelNeed(hop, view.date, tz);
        return need && !need.rough ? need.key : null;
      }),
    [view, tz, auto],
  );
  const found = useTravel(useShallow((s) => keys.map((key) => (key ? (s.entries[key]?.travel ?? null) : null))));
  return useMemo(
    () =>
      view.hops.map((hop, i) => {
        const t = hop.transport;
        if (t) return t.start !== null ? { start: t.start, end: transportEnd(t) } : null;
        const way = found[i];
        return way ? { start: way.start, end: way.end } : null;
      }),
    [view, found],
  );
}

/**
 * The bare grid of one day. The slot under the pointer shows as a dashed block that says its
 * time; pressing it adds an event there. A finger has no pointer to follow, so its first tap
 * shows the slot and its second adds.
 */
function Slots({ date, range, clock }: { date: DateStr; range: GridRange; clock: Clock }) {
  const [slot, setSlot] = useState<Minutes | null>(null);
  // Half an hour, or a whole one when the grid is zoomed far out.
  const step = slotMin(range);
  const at = (e: { clientY: number; currentTarget: HTMLElement }): Minutes => startAt(e.clientY - e.currentTarget.getBoundingClientRect().top, range, step, true);
  const box = useRef<HTMLDivElement>(null);
  const shown = slot !== null;
  // A slot shown by a tap has no pointer to leave it: a press anywhere else puts it away.
  useEffect(() => {
    if (!shown) return;
    const away = (e: PointerEvent) => {
      if (!(e.target instanceof Node) || !box.current?.contains(e.target)) setSlot(null);
    };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [shown]);
  return (
    <div
      ref={box}
      className="tg-slots"
      onPointerMove={(e) => {
        if (e.pointerType !== 'mouse') return;
        const next = at(e);
        setSlot((now) => (now === next ? now : next));
      }}
      onPointerLeave={(e) => {
        if (e.pointerType === 'mouse') setSlot(null);
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) setSlot(at(e));
      }}
    >
      {slot !== null && (
        <button
          type="button"
          tabIndex={-1}
          className="tg-slot"
          style={{ top: yOf(slot, range), height: yOf(slot + step, range) - yOf(slot, range) }}
          aria-label={`Add an event at ${formatTime(slot, clock)}`}
          onClick={() => {
            setSlot(null);
            // Made here it is as long as the slot, and its time is a flexible one: pressing a slot is not making an appointment.
            addEvent({ date, start: slot, estMin: step, flexible: true });
          }}
        >
          <Plus aria-hidden />
          {formatTime(slot, clock)}
        </button>
      )}
    </div>
  );
}

interface DayProps {
  view: DayView;
  /** The day's place among the days on screen, from 0. */
  at: number;
  range: GridRange;
  /** The day's own notes; the first lines show above its blocks. */
  notes: string;
  categories: Category[];
  places: Record<Id, Place>;
  selectedId: Id | null;
  clock: Clock;
  tz: string;
  /** Look up the way between stops without being asked, and show it where nothing is saved. */
  travel: boolean;
  /** The stretch whose transport panel is open, as its owner's key. */
  openTransport: string | null;
  dragging: boolean;
  /** The time now, when this day is today. */
  now: Minutes | null;
}

/** One day: its cell in the row above the grid, and its column of the grid. */
function TimeDayInner({ view, at, range, notes, categories, places, selectedId, clock, tz, travel, openTransport, dragging, now }: DayProps) {
  const spans = useHopSpans(view, tz, travel);
  const resizing = useResize((s) => (s.item?.date === view.date ? s.item : null));
  const layout = useMemo(() => layoutDay(view, range, spans), [view, range, spans]);
  /** The category the add box is open with (null for none); undefined while it is shut. */
  const [adding, setAdding] = useState<Id | null | undefined>(undefined);
  // On a shared trip that may only be looked at: no slot to add at, no edges to drag, no Add.
  const canEdit = useCanEdit();

  const categoryOf = (ev: TripEvent) => (ev.categoryId ? categories.find((c) => c.id === ev.categoryId) : undefined);
  const placeOf = (ev: TripEvent) => (ev.placeId ? places[ev.placeId] : undefined);
  const day = longDay(view.date);
  const column: CSSProperties = { gridColumn: at + 2 };

  /** A row drawn in the box it is given: an event, or transport in its compact form. */
  const draw = (row: GridRow, item: (Pick<GridItem, 'section' | 'index'> & Partial<Pick<GridItem, 'timed' | 'openEnd'>>) | null, fit: { event: ReturnType<typeof fitFor>; transport: TransportFit }) => {
    if (row.kind === 'event') {
      return (
        <EventRow
          key={rowKey(row)}
          row={row}
          category={categoryOf(row.event)}
          place={placeOf(row.event)}
          mainName={row.main ? faceFrom(row.main, placeOf(row.main) ?? null, categoryOf(row.main) ?? null).title || UNTITLED : null}
          selected={row.event.id === selectedId}
          clock={clock}
          section={item?.section ?? view.sections[view.sections.length - 1]!}
          index={item?.index ?? 0}
          fit={fit.event}
          loose={item?.timed === false ? true : undefined}
          openEnd={item?.openEnd}
        />
      );
    }
    if (row.kind === 'transport') {
      const hop = view.hops[row.hop]!;
      return <TransportRow key={rowKey(row)} hop={hop} date={view.date} tz={tz} clock={clock} auto={travel} selected={openTransport === ownerKey(hop.owner)} dragging={false} fit={fit.transport} />;
    }
    const loose = view.loose[row.loose]!;
    return <LooseRow key={rowKey(row)} loose={loose} date={view.date} clock={clock} selected={openTransport === ownerKey(loose.owner)} fit={fit.transport} />;
  };
  const ONE_LINE = { event: 'line', transport: 'line' } as const;

  // While something is dragged, an empty row says what dropping here does. It stands where the
  // button was and is as tall, so the grid under the pointer does not move when a drag starts.
  const hint = dragging && layout.shelf.length === 0 && adding === undefined;
  return (
    <>
      <div className="tg-shelf pan" style={{ ...column, gridRow: 1 }} role="group" aria-label={`${day}, any time`} data-drop-column>
        {notes.trim() !== '' && (
          <button
            type="button"
            className="tap border-l-2 border-rule-strong py-0.5 pr-1 pl-2 text-left text-[11.5px] leading-[1.4] text-text-2 hover:border-ink hover:text-ink"
            aria-label={canEdit ? 'Day notes. Open to read or edit' : 'Day notes. Open to read'}
            onClick={() => useUi.getState().openPanel({ kind: 'day', date: view.date })}
          >
            <span className="line-clamp-2 whitespace-pre-line">{notes.trim()}</span>
          </button>
        )}
        <div className="cal-list" data-drop-group data-drop-untimed data-date={view.date} data-part="">
          {layout.shelf.map((entry) => (
            <div key={entry.id} className="cal-list" data-drop-item={entry.id}>
              {entry.rows.map((row) => draw(row, entry, ONE_LINE))}
            </div>
          ))}
          {hint && <div className="drop-empty">Any time</div>}
        </div>
        {layout.tail.length > 0 && <div className="cal-list">{layout.tail.map((row) => draw(row, null, ONE_LINE))}</div>}
        {view.count === 0 && adding === undefined && <p className="px-1 text-[13px] text-text-2">Nothing planned yet.</p>}
        {!canEdit ? null : adding !== undefined ? (
          <AddBox date={view.date} partId={null} label="Add to this day" categories={categories} categoryId={adding} onCategory={setAdding} onDone={() => setAdding(undefined)} />
        ) : hint ? null : (
          // One button, where the list has one for each category: the box it opens has them all.
          <div className="add-row">
            <button type="button" className="add-cap" data-plain aria-label={`Add to ${day}`} onClick={() => setAdding(lastCategory(categories))}>
              <Plus aria-hidden />
              Add
            </button>
          </div>
        )}
      </div>

      <div className="tg-cell pan" style={{ ...column, gridRow: 2 }}>
        <div className="tg-col" role="group" aria-label={day} data-drop-time data-date={view.date} data-from={range.from} data-to={range.to} data-px={range.px} style={{ height: yOf(range.to, range) }}>
          {!dragging && canEdit && <Slots date={view.date} range={range} clock={clock} />}
          {layout.items.map((item) => {
            const row = item.row;
            // The block whose edge is being dragged is drawn as it would be, not as it is saved.
            const live = row.kind === 'event' && resizing?.id === row.event.id ? resizing : null;
            const top = live?.top ?? item.top;
            const height = live?.height ?? item.height;
            return (
              <div
                key={item.key}
                className="tg-item"
                data-indent={item.indent || undefined}
                data-kind={row.kind === 'event' ? 'event' : 'transport'}
                data-resizing={live?.edge}
                style={{ top, height, left: `${item.left * 100}%`, width: `${item.width * 100}%` }}
              >
                {draw(
                  live && row.kind === 'event' ? { ...row, event: { ...row.event, ...live.times } } : row,
                  live ? { ...item, openEnd: live.times.start !== null && live.times.end === null && live.times.estMin === null } : item,
                  { event: fitFor(height), transport: item.slim ? 'slim' : height >= TALL ? 'tall' : 'line' },
                )}
                {row.kind === 'event' &&
                  canEdit &&
                  edgesOf(item).map((edge) => (
                    <span
                      key={edge}
                      className="tg-resize"
                      data-edge={edge}
                      data-no-pan
                      aria-hidden
                      onPointerDown={(e) => resizeStart(e, { id: row.event.id, date: view.date, edge, top: item.top, height: item.height })}
                    />
                  ))}
                {live && (
                  <span className="tg-resize-tip" data-edge={live.edge} aria-hidden>
                    {live.label}
                  </span>
                )}
              </div>
            );
          })}
          {now !== null && now >= range.from && now <= range.to && <div className="tg-now" style={{ top: yOf(now, range) }} aria-hidden />}
        </div>
      </div>
    </>
  );
}

const TimeDay = memo(TimeDayInner);

/** The time now in the trip's zone, kept current to the minute. */
function useNow(tz: string): { date: DateStr; minutes: Minutes } {
  const [now, setNow] = useState(() => nowInZone(tz));
  useEffect(() => {
    const tick = () => setNow((was) => {
      const next = nowInZone(tz);
      return next.date === was.date && next.minutes === was.minutes ? was : next;
    });
    tick();
    const timer = setInterval(tick, 20_000);
    return () => clearInterval(timer);
  }, [tz]);
  return now;
}

export function TimeGrid({
  state,
  views,
  column: track,
  selectedId,
  clock,
  travel,
  openTransport,
  dragging,
}: {
  state: TripState;
  views: DayView[];
  /** The width of a day, as a grid track: a share of the width, or so many px while the plan slides. */
  column: string;
  selectedId: Id | null;
  clock: Clock;
  travel: boolean;
  openTransport: string | null;
  dragging: boolean;
}) {
  const { trip } = state;
  const hourPx = useUi((s) => s.hourPx);
  // The grid runs on to the end of the last way found, so one that leaves after midnight shows.
  const foundEnd = useTravel((s) => (travel ? lastFoundEnd(state, s.entries) : 0));
  const { from, to, px } = useMemo(() => gridRange(state, hourPx, foundEnd), [state, hourPx, foundEnd]);
  // The same object from one edit to the next, so a day is laid out again only when it changes.
  const range = useMemo(() => ({ from, to, px }), [from, to, px]);
  const now = useNow(trip.tz);

  // The grid holds the whole day and scrolls. It opens with the morning at the top, not the
  // night: when the timeline is first shown, and when another trip is opened. Leaving it, the
  // list starts from its own top again.
  const root = useRef<HTMLDivElement>(null);
  const opensAt = useRef(0);
  opensAt.current = yOf(openingHour(state), range);
  useLayoutEffect(() => {
    const scroller = root.current?.closest<HTMLElement>('[data-drag-scroll]');
    if (!scroller) return;
    // The rows above the grid stay in sight and can grow (a stay's band arrives, a block is
    // added to "Any time"). The grid then moves down with them: were the scroll to follow, as
    // browsers do to hold what is on screen still, the hour at the top would slip under them.
    scroller.style.overflowAnchor = 'none';
    scroller.scrollTop = opensAt.current;
    return () => {
      scroller.style.overflowAnchor = '';
      scroller.scrollTop = 0;
    };
  }, [trip.id]);

  // Ctrl and the wheel change how tall an hour is (a pinch on a trackpad too: a browser
  // reports it as the same thing). The time under the pointer stays under it. The wheel is
  // listened to here and not through React, whose listener may not stop the browser from
  // zooming the whole page as well. Not while an edge or a block is held: those read times
  // off the grid as it was when they were pressed.
  const held = useRef<{ minute: number; y: number } | null>(null);
  const exact = useRef(hourPx);
  useEffect(() => {
    const scroller = root.current?.closest<HTMLElement>('[data-drag-scroll]');
    if (!scroller) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      if (isResizing() || isDragging()) return;
      const ui = useUi.getState();
      // Many small steps add up here; a height set anywhere else starts it again.
      if (Math.abs(exact.current - ui.hourPx) >= 2) exact.current = ui.hourPx;
      exact.current = zoomBy(exact.current, e.deltaY, e.deltaMode);
      const next = hourPxOf(exact.current);
      if (next === ui.hourPx) return;
      const col = root.current?.querySelector<HTMLElement>('.tg-col[data-drop-time]');
      // Read off the grid as it is drawn now. Where a turn before this one has not been drawn
      // yet, the minute it held is still the one to hold.
      if (col && !held.current) {
        // Under the pointer, or at the nearest edge of the grid that is in sight.
        const y = Math.min(scroller.getBoundingClientRect().bottom, Math.max(pinnedBottom(scroller), e.clientY));
        held.current = { minute: Math.max(0, (y - col.getBoundingClientRect().top) / (Number(col.dataset.px) || 1)), y };
      }
      ui.setPrefs({ hourPx: next });
    };
    scroller.addEventListener('wheel', onWheel, { passive: false });
    return () => scroller.removeEventListener('wheel', onWheel);
  }, []);
  // Drawn at its new height, the grid is scrolled so that minute is where it was.
  useLayoutEffect(() => {
    const keep = held.current;
    held.current = null;
    const col = root.current?.querySelector<HTMLElement>('.tg-col[data-drop-time]');
    const scroller = root.current?.closest<HTMLElement>('[data-drag-scroll]');
    if (!keep || !col || !scroller) return;
    scroller.scrollTop += col.getBoundingClientRect().top + keep.minute * px - keep.y;
  }, [px]);

  const hours: Minutes[] = [];
  for (let m = from; m <= to; m += 60) hours.push(m);
  // Between the hours: dotted half hours, and quarters too once there is the room. None when the hours are close.
  const within = px * 60 >= 120 ? [15, 30, 45] : px * 60 >= 40 ? [30] : [];
  const halves = hours.slice(0, -1).flatMap((m) => within.map((part) => m + part));

  return (
    <div ref={root} className="tg" style={{ gridTemplateColumns: `${TIME_GUTTER}px repeat(${views.length}, ${track})` }}>
      <div className="tg-shelf-name" style={{ gridColumn: 1, gridRow: 1 }} data-pan-keep data-pinned aria-hidden>
        Any time
      </div>

      <div className="tg-cell tg-gutter" style={{ gridColumn: 1, gridRow: 2 }} aria-hidden>
        <div className="tg-col" style={{ height: yOf(to, range) }}>
          {hours.map((m) => (
            <span key={m} className="tg-hour" style={{ top: yOf(m, range) }}>
              {hourLabel(m, clock)}
              {m > 1440 && <sup className="cal-plus">+1</sup>}
            </span>
          ))}
        </div>
      </div>

      {/* The lines of the grid, once, under every day. */}
      <div className="tg-cell tg-lines" style={{ gridColumn: '2 / -1', gridRow: 2 }} aria-hidden>
        <div className="tg-col" style={{ height: yOf(to, range) }}>
          {hours.map((m) => (
            <i key={m} style={{ top: yOf(m, range) }} />
          ))}
          {halves.map((m) => (
            <i key={m} data-half style={{ top: yOf(m, range) }} />
          ))}
        </div>
      </div>

      {views.map((view, i) => (
        <TimeDay
          key={view.date}
          view={view}
          at={i}
          range={range}
          notes={state.days[view.date]?.notes ?? ''}
          categories={trip.categories}
          places={state.places}
          selectedId={selectedId}
          clock={clock}
          tz={trip.tz}
          travel={travel}
          openTransport={openTransport}
          dragging={dragging}
          now={now.date === view.date ? now.minutes : null}
        />
      ))}
    </div>
  );
}
