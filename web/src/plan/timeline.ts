/**
 * The day against the clock (docs/plan.md §8, "The timeline"): where each block of a day goes
 * on a grid of hours.
 *
 * A block with a clock time sits at that time and is as tall as it is long. A block with no
 * clock time that is under a part of the day sits where that part starts, in the day's order,
 * after whatever is fixed before it: the list, hung on the clock. A block with neither is not on
 * the grid at all; it goes on the shelf above it. Transport with clock times sits at them;
 * transport without stays beside the block it is listed with.
 *
 * Blocks that would cover each other are set side by side. All of it is plain arithmetic on a
 * day as `buildDay` gives it, tested without a page; TimeGrid.tsx draws it.
 *
 * The grid can be zoomed: an hour is `HOUR_PX` tall to start with, and anything from
 * `HOUR_PX_MIN` to `HOUR_PX_MAX`. The scale is part of the grid's range (`GridRange.px`), so
 * everything that turns a time into a place on the grid, or back, goes by it.
 */
import { NIGHT_END, endOf, transportEnd } from '@shared';
import type { DayLoose, DayRow, DaySection, DayView, Minutes, TripEvent, TripState } from '@shared';

/** The height of an hour as the grid first opens, in CSS px: a pixel to the minute. */
export const HOUR_PX = 60;
/** How far the grid zooms out (the whole day in under 600px) and in (a quarter of an hour as tall as an hour first is). */
export const HOUR_PX_MIN = 24;
export const HOUR_PX_MAX = 240;
/** The most one turn of the wheel changes the zoom by, as a power of e: a little over a fifth. */
const ZOOM_STEP_MOST = 0.2;

/** A height the grid can give an hour: within the zoom's range, and even, so every hour and half-hour line is on a whole pixel. */
export function hourPxOf(value: number): number {
  if (!Number.isFinite(value)) return HOUR_PX;
  return Math.min(HOUR_PX_MAX, Math.max(HOUR_PX_MIN, Math.round(value / 2) * 2));
}

/**
 * The height of an hour after a turn of the wheel with Ctrl held, or a pinch on a trackpad,
 * which a browser reports the same way. Away from the person (a negative `deltaY`) zooms in.
 * It takes and gives the height before it is rounded to one the grid can use, so that many
 * small steps add up; the caller keeps that and rounds with `hourPxOf`.
 */
export function zoomBy(exact: number, deltaY: number, deltaMode = 0): number {
  // In px, whatever the wheel counts in: lines, or pages.
  const dy = deltaMode === 1 ? deltaY * 33 : deltaMode === 2 ? deltaY * 300 : deltaY;
  // A pinch comes as many small steps, each a hundredth of its size; a wheel turns a notch at
  // a time, a hundred or so, which would be far too much at that rate: no one step counts
  // for more than `ZOOM_STEP_MOST`. A bigger turn is never a smaller zoom.
  const turn = Math.max(-ZOOM_STEP_MOST, Math.min(ZOOM_STEP_MOST, dy * 0.01));
  return Math.min(HOUR_PX_MAX, Math.max(HOUR_PX_MIN, exact * Math.exp(-turn)));
}
/** A drop on the grid lands on a multiple of this. */
export const SNAP_MIN = 15;
/** The slot a press on the empty grid offers. */
export const SLOT_MIN = 30;

/** The room a block needs for one line of words, and the least it is ever given. */
export const EVENT_LINE = 24;
export const EVENT_LEAST = 16;
/** How tall a block with a start and no known end stands, and how many minutes it is taken to last. */
export const EVENT_OPEN = 30;
/** A block with no clock time, under its part of the day. */
export const FLOAT_LINE = 26;
/** One line of transport, the height under which it is drawn as its strip alone, and the least it is given. */
export const TRANSPORT_LINE = 20;
export const TRANSPORT_SLIM = 14;
export const TRANSPORT_LEAST = 4;
/** Two blocks whose boxes overlap by no more than this are not side by side for it. */
const TOUCH = 2;

/** The grid never opens later than this, so there is room above a late first event to add one. */
const DAY_START = 7 * 60;
/** Nor does it run on past six the next morning. */
export const MAX_END = NIGHT_END;

export interface GridRange {
  /** The first and last minute on the grid, both on the hour. `to` passes 1440 when something runs past midnight. */
  from: Minutes;
  to: Minutes;
  /** The height of a minute, in CSS px: 1 until the grid is zoomed. */
  px: number;
}

/** How tall a block with a start and no known end stands at this scale: half an hour, and never less than when the grid first opens. */
const openHeight = (range: GridRange): number => Math.max(EVENT_OPEN, Math.round(EVENT_OPEN * range.px));

/** The slot a press on the empty grid offers at this scale: half an hour, or a whole one where half would be too thin to read. */
export function slotMin(range: GridRange): Minutes {
  return SLOT_MIN * range.px < 20 ? 60 : SLOT_MIN;
}

/** The earliest start and the latest end of anything with a clock time in the trip. */
function clockSpan(state: TripState): { first: number; last: number } {
  let first = Infinity;
  let last = 0;
  const see = (start: Minutes | null, end: Minutes | null): void => {
    if (start === null) return;
    first = Math.min(first, start);
    last = Math.max(last, end ?? start + EVENT_OPEN);
  };
  for (const ev of Object.values(state.events)) {
    see(ev.start, endOf(ev));
    if (ev.inbound) see(ev.inbound.start, transportEnd(ev.inbound));
  }
  for (const day of Object.values(state.days)) if (day.outbound) see(day.outbound.start, transportEnd(day.outbound));
  return { first, last };
}

/**
 * The hours the grid shows, the same for every day of the trip so that paging through the days
 * moves nothing: the whole day, midnight to midnight, and on to the end of whatever runs past
 * it. That takes in the ways found for the trip's stretches (`foundEnd`: when the last of them
 * is over), so the way back after a stop that ends at midnight has a place on the grid. The
 * grid scrolls; it opens at `openingHour`. `hourPx` is how tall the zoom makes an hour.
 */
export function gridRange(state: TripState, hourPx: number = HOUR_PX, foundEnd: Minutes = 0): GridRange {
  const last = Math.max(clockSpan(state).last, foundEnd);
  return { from: 0, to: Math.min(MAX_END, Math.max(1440, Math.ceil(last / 60) * 60)), px: hourPxOf(hourPx) / 60 };
}

/**
 * The hour the grid is scrolled to when it opens, so that the night's empty hours are above
 * and the day starts at the top: an hour before the trip's earliest clock time, and no later
 * than its first part of the day starts or seven in the morning.
 */
export function openingHour(state: TripState): Minutes {
  const { parts, usesParts } = state.trip;
  const firstPart = usesParts && parts.length > 0 ? Math.min(...parts.map((p) => p.from)) : Infinity;
  const hour = (m: number): number => Math.floor(m / 60) * 60;
  return Math.max(0, Math.min(DAY_START, hour(firstPart), hour(clockSpan(state).first) - 60));
}

/** Where a minute is on the grid, in px from its top: a whole pixel, whatever the scale. */
export function yOf(min: Minutes, range: GridRange): number {
  return Math.round((min - range.from) * range.px);
}

/**
 * The start a drop or a press at `y` px down the grid stands for, to the nearest `step`
 * minutes (`floor` for the slot under a pointer). Kept on the grid and on the day: a start is
 * never past 23:59.
 */
export function startAt(y: number, range: GridRange, step: number, floor = false): Minutes {
  const raw = range.from + y / range.px;
  // A pixel divided by a scale that is not a whole number can come out a hair under the
  // minute it stands for (46 / (46 / 60) is 59.999...): a press on a slot's own line is in
  // that slot, not the one before.
  const snapped = (floor ? Math.floor(raw / step + 1e-6) : Math.round(raw / step)) * step;
  return Math.max(range.from, Math.min(Math.min(range.to, 1440) - step, snapped));
}

/** The rows of a day that the timeline draws: events and transport. Free time is the room between them. */
export type GridRow = Extract<DayRow, { kind: 'event' | 'transport' | 'loose' }>;

/** Clock times to draw something at. A null end is one that is not known. */
export interface Span {
  start: Minutes;
  end: Minutes | null;
}

export interface GridItem {
  key: string;
  row: GridRow;
  /** Its box, in px from the top of the grid. The block is drawn a little short of it, so two that meet don't touch. */
  top: number;
  height: number;
  /** Set by the clock. False for one that sits in order under its part of the day. */
  timed: boolean;
  /** Its share of the day's width, 0 to 1: where it starts and how wide it is. */
  left: number;
  width: number;
  /** Transport with too little room for words: drawn as its strip alone. */
  slim: boolean;
  /** A fixed start and no known end. */
  openEnd: boolean;
  /** A backup under an event that has no clock time: stepped in, as in the list. */
  indent: boolean;
  /** For an event: the part it is listed under and its place there, for moving it with the keyboard. */
  section: DaySection | null;
  index: number;
}

/** One event that is not on the grid, with what is listed with it. */
export interface ShelfEntry {
  /** The main event's id. */
  id: string;
  section: DaySection;
  index: number;
  rows: GridRow[];
}

export interface DayLayout {
  /** What is on the grid, in the day's order. */
  items: GridItem[];
  /** Events with neither a clock time nor a part of the day, above the grid. */
  shelf: ShelfEntry[];
  /** Transport with no clock time on a day with nothing on the grid (see DayView.tail), after the shelf. */
  tail: GridRow[];
}

export function rowKey(row: GridRow): string {
  return row.kind === 'event' ? `ev-${row.event.id}` : row.kind === 'transport' ? `tr-${row.hop}` : `loose-${row.loose}`;
}

/** The clock times of transport that is saved with some. */
export function looseSpan(loose: DayLoose | undefined): Span | null {
  const t = loose?.transport;
  return t && t.start !== null ? { start: t.start, end: transportEnd(t) } : null;
}

interface Box extends GridItem {
  seq: number;
  kind: 'event' | 'transport';
  /** How tall its clock times make it; 0 when they don't say. */
  natural: number;
  col: number;
}

/**
 * Lays a day out on the grid. `hopSpans` gives the clock times of each stretch's transport, in
 * the order of `view.hops`: those saved with it, or those of the way found for it; null where
 * it has none.
 */
export function layoutDay(view: DayView, range: GridRange, hopSpans: readonly (Span | null)[]): DayLayout {
  const total = yOf(range.to, range);
  /** How tall these clock times are on the grid. */
  const tall = (start: Minutes, end: Minutes): number => Math.max(0, yOf(end, range) - yOf(start, range));
  const open = openHeight(range);
  const boxes: Box[] = [];
  const shelf: ShelfEntry[] = [];
  const tail: GridRow[] = [];
  /** Where the next block with no clock time goes. */
  let cursor = 0;

  const put = (row: GridRow, kind: Box['kind'], top: number, height: number, more: Partial<Box> = {}): Box => {
    const box: Box = {
      key: rowKey(row),
      row,
      top,
      height,
      timed: false,
      left: 0,
      width: 1,
      slim: false,
      openEnd: false,
      indent: false,
      section: null,
      index: 0,
      seq: boxes.length,
      kind,
      natural: 0,
      col: 0,
      ...more,
    };
    boxes.push(box);
    return box;
  };
  const spanOf = (row: GridRow): Span | null => (row.kind === 'transport' ? (hopSpans[row.hop] ?? null) : row.kind === 'loose' ? looseSpan(view.loose[row.loose]) : null);

  /** Transport at its clock times. What follows it in the day's order starts under a whole line of it. */
  const ride = (row: GridRow, span: Span): void => {
    const natural = span.end !== null ? tall(span.start, span.end) : 0;
    const box = put(row, 'transport', yOf(span.start, range), Math.max(natural, TRANSPORT_LINE), { timed: true, natural });
    cursor = Math.max(cursor, box.top + box.height);
  };

  for (const section of view.sections) {
    // Where the blocks so far end, before the part's own line moves the next one down.
    let reached = cursor;
    // A part of the day with nothing in it moves nothing down.
    if (section.part && section.entries.length > 0) cursor = Math.max(cursor, yOf(section.part.from, range));
    section.entries.forEach((entry, index) => {
      const main = entry.rows.find((r) => r.kind === 'event' && r.main === null);
      const start = main?.kind === 'event' ? main.event.start : null;
      // Neither a clock time nor a part of the day: the plan doesn't say when, so it is not on the grid.
      if (!section.part && start === null) {
        const rows: GridRow[] = [];
        for (const row of entry.rows) {
          if (row.kind === 'event') rows.push(row);
          else if (row.kind === 'transport' || row.kind === 'loose') {
            const span = spanOf(row);
            if (span) ride(row, span);
            else rows.push(row);
          }
        }
        shelf.push({ id: entry.id, section, index, rows });
        reached = cursor;
        return;
      }

      let mainBox: Box | null = null;
      for (const row of entry.rows) {
        if (row.kind === 'event') {
          const ev = row.event;
          const where = { section, index };
          if (ev.start !== null) {
            const end = endOf(ev);
            const natural = end !== null ? tall(ev.start, end) : 0;
            const box = put(row, 'event', yOf(ev.start, range), Math.max(end !== null ? natural : open, EVENT_LINE), { ...where, timed: true, natural: end !== null ? natural : open, openEnd: end === null });
            cursor = Math.max(cursor, box.top + box.height);
            if (row.main === null) mainBox = box;
          } else if (row.main !== null && mainBox?.timed) {
            // A backup with no time of its own is for its event's time: it stands beside it.
            put(row, 'event', mainBox.top, mainBox.height, { ...where, timed: true, natural: mainBox.natural, openEnd: mainBox.openEnd });
          } else {
            const box = put(row, 'event', cursor, Math.max(Math.round((ev.estMin ?? 0) * range.px), FLOAT_LINE), { ...where, indent: row.main !== null });
            cursor = box.top + box.height;
            if (row.main === null) mainBox = box;
          }
        } else if (row.kind === 'transport' || row.kind === 'loose') {
          const span = spanOf(row);
          if (span) {
            ride(row, span);
          } else if (!mainBox && start !== null) {
            // No clock times, and listed above the event it arrives at: it ends where that
            // starts. It is the way there, so it may stand above the line of the part of the
            // day the event is in, as far up as where the blocks before it end.
            put(row, 'transport', Math.max(reached, yOf(start, range) - TRANSPORT_LINE), TRANSPORT_LINE);
          } else {
            const box = put(row, 'transport', cursor, TRANSPORT_LINE);
            cursor = box.top + box.height;
          }
        }
      }
      reached = cursor;
    });
  }
  // Transport that belongs under no event: the way to the night's stay after blocks with no
  // place, or between two stays on a day with no stops. Without clock times it comes after
  // everything on the grid; on a day with nothing there, it goes above with the rest.
  const any = boxes.length > 0;
  for (const row of view.tail) {
    if (row.kind !== 'transport' && row.kind !== 'loose') continue;
    const span = spanOf(row);
    if (span) {
      ride(row, span);
    } else if (any) {
      const box = put(row, 'transport', cursor, TRANSPORT_LINE);
      cursor = box.top + box.height;
    } else {
      tail.push(row);
    }
  }

  // Something short keeps a whole line only where the next fixed thing leaves it the room. An
  // event with no known end is drawn no further than that either: its height is not a length.
  for (const box of boxes) {
    if (!box.timed) continue;
    const line = box.kind === 'event' ? EVENT_LINE : TRANSPORT_LINE;
    const loose = box.kind === 'event' && box.openEnd;
    if (box.natural >= line && !loose) continue;
    let room = Infinity;
    for (const other of boxes) if (other !== box && other.timed && other.top > box.top) room = Math.min(room, other.top - box.top);
    const least = box.kind === 'event' ? EVENT_LEAST : TRANSPORT_LEAST;
    box.height = loose ? Math.max(least, Math.min(box.height, room)) : Math.max(box.natural, least, Math.min(line, room));
  }
  for (const box of boxes) {
    // Kept on the grid, top and bottom.
    const least = box.kind === 'event' ? EVENT_LEAST : TRANSPORT_LEAST;
    if (box.top < 0) {
      box.height = Math.max(least, box.height + box.top);
      box.top = 0;
    }
    if (box.top + box.height > total) {
      box.top = Math.min(box.top, Math.max(0, total - least));
      box.height = Math.max(least, total - box.top);
    }
    box.slim = box.kind === 'transport' && box.height < TRANSPORT_SLIM;
  }
  sideBySide(boxes);

  return {
    items: boxes.map(({ seq: _seq, kind: _kind, natural: _natural, col: _col, ...item }) => item),
    shelf,
    tail,
  };
}

const overlap = (a: Box, b: Box): boolean => a.top + a.height - b.top > TOUCH && b.top + b.height - a.top > TOUCH;

/**
 * Gives every box its share of the width. Boxes that overlap, one through another, are one
 * bunch; each takes the first column free at its top, and the bunch is as many columns wide as
 * it needed. A box then spreads right over the columns nothing beside it uses.
 */
function sideBySide(boxes: Box[]): void {
  const order = [...boxes].sort((a, b) => a.top - b.top || b.height - a.height || a.seq - b.seq);
  let bunch: Box[] = [];
  /** The foot of the last box in each column of the bunch. */
  let feet: number[] = [];
  let foot = -Infinity;
  const close = (): void => {
    const cols = feet.length;
    for (const box of bunch) {
      let span = 1;
      while (box.col + span < cols && !bunch.some((o) => o.col === box.col + span && overlap(o, box))) span++;
      box.left = box.col / cols;
      box.width = span / cols;
    }
    bunch = [];
    feet = [];
    foot = -Infinity;
  };
  for (const box of order) {
    if (bunch.length > 0 && foot - box.top <= TOUCH) close();
    let col = feet.findIndex((f) => f - box.top <= TOUCH);
    if (col < 0) col = feet.length;
    feet[col] = box.top + box.height;
    box.col = col;
    bunch.push(box);
    foot = Math.max(foot, box.top + box.height);
  }
  close();
}

/** How much a block of this height can show (see plan.css): its words on one small line, one line, two, or as in the list. */
/** An edge of a block on the grid: its top, where it starts, or its foot, where it ends. */
export type Edge = 'start' | 'end';
/** What says when an event is and how long it takes. */
export type Times = Pick<TripEvent, 'start' | 'end' | 'estMin'>;

/** The edges a block on the grid can be dragged by. */
export function edgesOf(item: Pick<GridItem, 'row' | 'timed'>): readonly Edge[] {
  const row = item.row;
  if (row.kind !== 'event') return NO_EDGES;
  if (row.event.start !== null) return BOTH_EDGES;
  // A backup standing in its event's box has no times of its own to change.
  if (row.main !== null && item.timed) return NO_EDGES;
  // No clock time: there is only how long it takes.
  return FOOT;
}
const NO_EDGES: readonly Edge[] = [];
const BOTH_EDGES: readonly Edge[] = ['start', 'end'];
const FOOT: readonly Edge[] = ['end'];

const snap = (min: number): Minutes => Math.round(min / SNAP_MIN) * SNAP_MIN;

/**
 * What dragging an edge of a block to a minute of the day changes. The other edge stays where
 * it is, and the block is never shorter than a step.
 *  - The top (only of a block with a clock time): its start, to the nearest step of the clock.
 *    With a rough length and no end, the length changes with it, so the foot stays.
 *  - The foot: its end, to the nearest step of the clock. With a rough length and no end, it
 *    is the rough length that changes, to a whole number of steps; and so too for a block with
 *    no clock time, which stands at `top` only because of what is above it.
 * `range` is the grid: nothing is dragged off it. Null when nothing would change.
 */
export function dragEdge(ev: Times, edge: Edge, minute: number, range: GridRange, top: Minutes = ev.start ?? 0): Partial<Times> | null {
  if (edge === 'start') {
    if (ev.start === null) return null;
    const foot = ev.end ?? (ev.estMin !== null ? ev.start + ev.estMin : null);
    const first = Math.max(0, range.from);
    const last = Math.min(1440, foot ?? Infinity) - SNAP_MIN;
    if (last < first) return null;
    const start = Math.max(first, Math.min(last, snap(minute)));
    if (start === ev.start) return null;
    return ev.end === null && foot !== null ? { start, estMin: foot - start } : { start };
  }
  if (ev.start !== null && (ev.end !== null || ev.estMin === null)) {
    if (ev.start + SNAP_MIN > range.to) return null;
    const end = Math.max(ev.start + SNAP_MIN, Math.min(range.to, snap(minute)));
    return end === ev.end ? null : { end };
  }
  const from = ev.start ?? top;
  const most = Math.floor((range.to - from) / SNAP_MIN) * SNAP_MIN;
  if (most < SNAP_MIN) return null;
  const estMin = Math.max(SNAP_MIN, Math.min(most, snap(minute - from)));
  return estMin === ev.estMin ? null : { estMin };
}

/** The box a block with these times is drawn in while an edge of it is dragged: its top and height. `top` is where a block with no clock time stands. */
export function boxOf(times: Times, range: GridRange, top: number): { top: number; height: number } {
  const total = yOf(range.to, range);
  if (times.start === null) return { top, height: Math.min(Math.max(Math.round((times.estMin ?? 0) * range.px), FLOAT_LINE), Math.max(EVENT_LEAST, total - top)) };
  const y = yOf(times.start, range);
  const length = times.end !== null ? times.end - times.start : times.estMin;
  const height = length !== null ? Math.max(yOf(times.start + length, range) - y, EVENT_LEAST) : openHeight(range);
  return { top: y, height: Math.min(height, Math.max(EVENT_LEAST, total - y)) };
}

export type Fit = 'tiny' | 'line' | 'two' | 'full';

export function fitFor(height: number): Fit {
  return height < 22 ? 'tiny' : height < 42 ? 'line' : height < 64 ? 'two' : 'full';
}
