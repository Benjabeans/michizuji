// Pure helpers for the trip map: no MapLibre, no DOM. Covered by geometry.test.ts.
import type { BoundsPair, LngLatPair, MapLine, MapPadding, MapStop } from './types.ts';

/** Fitting never zooms in further than this, so a tight cluster still shows its streets. */
export const FIT_MAX_ZOOM = 15;
/** Zoom used when there is a single stop (or all stops share one spot). */
export const SINGLE_STOP_ZOOM = 14;
/** A selected pin closer than this to the edge of the padded view brings the camera to it. */
export const EDGE_MARGIN = 40;
/** Room kept around the outermost pins when fitting, on top of the host's padding. */
export const FIT_INSET = 44;
/** Tooltip: space between the pin's edge and the tooltip, and between the tooltip and the map's edge. */
export const TIP_GAP = 6;
export const TIP_MARGIN = 8;

export function isValidLngLat(lng: number, lat: number): boolean {
  return (
    Number.isFinite(lng) && Number.isFinite(lat) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180
  );
}

export function resolvePadding(p?: Partial<MapPadding>): MapPadding {
  const clean = (v: number | undefined): number =>
    typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0;
  return { top: clean(p?.top), right: clean(p?.right), bottom: clean(p?.bottom), left: clean(p?.left) };
}

export function paddingEqual(a: MapPadding, b: MapPadding): boolean {
  return a.top === b.top && a.right === b.right && a.bottom === b.bottom && a.left === b.left;
}

function round6(v: number): string {
  return String(Number(v.toFixed(6)));
}

/** Google Maps search link for a coordinate; opens directions-ready on phones. */
export function googleMapsUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps/search/?api=1&query=${round6(lat)},${round6(lng)}`;
}

/** The pin's accessible name, e.g. "Stop 9: Mount Hakodate". */
export function pinLabel(stop: Pick<MapStop, 'title' | 'n' | 'state' | 'label'>): string {
  if (stop.label?.trim()) return stop.label.trim();
  const title = stop.title.trim() || 'Untitled place';
  if (stop.state === 'candidate') return `Not placed yet: ${title}`;
  if (stop.state === 'backup') return stop.n === null ? `Backup: ${title}` : `Stop ${stop.n}, backup: ${title}`;
  return stop.n === null ? title : `Stop ${stop.n}: ${title}`;
}

/** How many of the stops in one pin are named in its accessible name before "and N more". */
const NAMED = 6;

/**
 * The accessible name of a pin that stands for these stops. One stop is named as it always is;
 * several (stops that share a number, joined into one pin) are counted and named in order.
 */
export function tileLabel(stops: readonly Pick<MapStop, 'title' | 'n' | 'state' | 'label'>[]): string {
  if (stops.length === 0) return 'Untitled place';
  if (stops.length === 1) return pinLabel(stops[0]!);
  const names = stops.slice(0, NAMED).map(pinLabel);
  const rest = stops.length - names.length;
  return `${stops.length} stops in one pin: ${names.join('; ')}${rest > 0 ? `; and ${rest} more` : ''}`;
}

/**
 * Stacking order for pins that overlap: the selected pin above everything, then placed stops,
 * backups, candidates. Within a group the lower number sits on top, so the day reads from 1.
 * Hover and keyboard focus lift a pin above all but the selected one (see map.css).
 */
export function pinZIndex(stop: Pick<MapStop, 'n' | 'state'>, selected: boolean): number {
  if (selected) return 1000;
  const base = stop.state === 'placed' ? 600 : stop.state === 'backup' ? 400 : 200;
  const order = stop.n === null ? 0 : 199 - Math.min(Math.max(Math.round(stop.n), 0), 199);
  return base + order;
}

/**
 * The stops a fit should frame: the planned ones. Candidates are ideas scattered around the
 * area, and framing them would pull the view off the day; they count only when nothing is planned.
 */
export function stopsToFit<T extends Pick<MapStop, 'state'>>(stops: readonly T[]): readonly T[] {
  const planned = stops.filter((s) => s.state !== 'candidate');
  return planned.length > 0 ? planned : stops;
}

export function boundsOfStops(stops: readonly Pick<MapStop, 'lat' | 'lng'>[]): BoundsPair | null {
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  for (const p of stops) {
    if (!isValidLngLat(p.lng, p.lat)) continue;
    w = Math.min(w, p.lng);
    e = Math.max(e, p.lng);
    s = Math.min(s, p.lat);
    n = Math.max(n, p.lat);
  }
  if (w === Infinity) return null;
  return [
    [w, s],
    [e, n],
  ];
}

export type FitPlan =
  | { kind: 'bounds'; bounds: BoundsPair }
  | { kind: 'center'; center: LngLatPair; zoom: number }
  | { kind: 'none' };

/** What a new fitKey should do with the camera. */
export function planFit(
  stops: readonly Pick<MapStop, 'lat' | 'lng'>[],
  fallback?: BoundsPair,
): FitPlan {
  const b = boundsOfStops(stops);
  if (!b) {
    if (fallback && isValidLngLat(fallback[0][0], fallback[0][1]) && isValidLngLat(fallback[1][0], fallback[1][1])) {
      return { kind: 'bounds', bounds: fallback };
    }
    return { kind: 'none' };
  }
  const [[w, s], [e, n]] = b;
  // About 10 m: treat as one spot rather than zooming to the max.
  if (Math.abs(e - w) < 1e-4 && Math.abs(n - s) < 1e-4) {
    return { kind: 'center', center: [(w + e) / 2, (s + n) / 2], zoom: SINGLE_STOP_ZOOM };
  }
  return { kind: 'bounds', bounds: b };
}

/** The host's padding plus a fixed inset, shrunk if it would leave no room for the stops. */
export function fitPadding(pad: MapPadding, size: { width: number; height: number }): MapPadding {
  const inset = (avail: number) => Math.max(0, Math.min(FIT_INSET, avail / 4));
  const h = Math.max(0, size.width - pad.left - pad.right);
  const v = Math.max(0, size.height - pad.top - pad.bottom);
  const p = {
    top: pad.top + inset(v),
    bottom: pad.bottom + inset(v),
    left: pad.left + inset(h),
    right: pad.right + inset(h),
  };
  // If the host's padding alone eats the map, fall back to the inset so fitting still works.
  if (p.left + p.right >= size.width - 8 || p.top + p.bottom >= size.height - 8) {
    const i = Math.max(0, Math.min(FIT_INSET, size.width / 6, size.height / 6));
    return { top: i, right: i, bottom: i, left: i };
  }
  return p;
}

interface Pt {
  x: number;
  y: number;
}
interface Size {
  width: number;
  height: number;
}

/** True when a pin at screen point `pt` is outside the padded view or within `margin` px of its edge. */
export function needsReveal(pt: Pt, size: Size, pad: MapPadding, margin = EDGE_MARGIN): boolean {
  if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) return true;
  return (
    pt.x < pad.left + margin ||
    pt.x > size.width - pad.right - margin ||
    pt.y < pad.top + margin ||
    pt.y > size.height - pad.bottom - margin
  );
}

/** Pixel offset that brings `pt` to the centre of the padded view (for Map.panBy). */
export function revealOffset(pt: Pt, size: Size, pad: MapPadding): [number, number] {
  const cx = (pad.left + size.width - pad.right) / 2;
  const cy = (pad.top + size.height - pad.bottom) / 2;
  return [pt.x - cx, pt.y - cy];
}

export type TipSide = 'right' | 'left' | 'below' | 'above';
export interface TipPlacement {
  x: number;
  y: number;
  side: TipSide;
}

/**
 * Where to put the selected stop's tooltip (top-left corner, in map pixels). Tries right, left,
 * below, above the pin; the first that fits inside the padded view wins, so the tooltip never
 * covers its pin. Only when nothing fits (a tiny map) does it fall back to the roomiest side,
 * clamped inside the map. `pinHalf` is half the pin's width; a block of pins, which is not
 * square, gives half its height as `pinHalfY`.
 */
export function placeTooltip(o: {
  anchor: Pt;
  pinHalf: number;
  pinHalfY?: number;
  tip: { w: number; h: number };
  view: Size;
  pad: MapPadding;
  gap?: number;
  margin?: number;
}): TipPlacement {
  const { anchor: a, pinHalf, tip, view, pad } = o;
  const gap = o.gap ?? TIP_GAP;
  const m = o.margin ?? TIP_MARGIN;
  let l = pad.left + m;
  let t = pad.top + m;
  let r = view.width - pad.right - m;
  let b = view.height - pad.bottom - m;
  if (r - l < tip.w || b - t < tip.h) {
    l = m;
    t = m;
    r = view.width - m;
    b = view.height - m;
  }
  const clamp = (v: number, lo: number, hi: number) => (hi < lo ? lo : Math.min(Math.max(v, lo), hi));
  const halfY = o.pinHalfY ?? pinHalf;
  const off = pinHalf + gap;
  const offY = halfY + gap;
  const sideY = clamp(a.y - halfY, t, b - tip.h);
  const sideX = clamp(a.x - tip.w / 2, l, r - tip.w);
  const candidates: (TipPlacement & { room: number })[] = [
    { side: 'right', x: a.x + off, y: sideY, room: r - (a.x + off + tip.w) },
    { side: 'left', x: a.x - off - tip.w, y: sideY, room: a.x - off - tip.w - l },
    { side: 'below', x: sideX, y: a.y + offY, room: b - (a.y + offY + tip.h) },
    { side: 'above', x: sideX, y: a.y - offY - tip.h, room: a.y - offY - tip.h - t },
  ];
  let pick = candidates.find((c) => c.room >= 0);
  if (!pick) {
    pick = candidates.reduce((best, c) => (c.room > best.room ? c : best));
    pick = {
      ...pick,
      x: clamp(pick.x, m, view.width - m - tip.w),
      y: clamp(pick.y, m, view.height - m - tip.h),
    };
  }
  return { side: pick.side, x: Math.round(pick.x), y: Math.round(pick.y) };
}

/** True when the point is inside the map's own box (the pin can be seen at all). */
export function isOnScreen(pt: Pt, size: Size, slack = 0): boolean {
  return pt.x >= -slack && pt.y >= -slack && pt.x <= size.width + slack && pt.y <= size.height + slack;
}

export function linesEqual(a: readonly MapLine[], b: readonly MapLine[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const p = a[i]!;
    const q = b[i]!;
    if (p === q) continue;
    if (p.kind !== q.kind || (p.color ?? null) !== (q.color ?? null) || p.coords.length !== q.coords.length) return false;
    if ((p.stretch ?? null) !== (q.stretch ?? null) || (p.strength ?? 'solid') !== (q.strength ?? 'solid') || !!p.back !== !!q.back || !!p.front !== !!q.front) return false;
    if ((p.from ?? '') !== (q.from ?? '') || (p.to ?? '') !== (q.to ?? '') || !!p.local !== !!q.local) return false;
    for (let k = 0; k < p.coords.length; k++) {
      const m = p.coords[k]!;
      const n = q.coords[k]!;
      if (m[0] !== n[0] || m[1] !== n[1]) return false;
    }
  }
  return true;
}

/** [[west, south], [east, north]] around the lines' points, or null when they have none. */
export function boundsOfLines(lines: readonly MapLine[]): BoundsPair | null {
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  for (const line of lines) {
    for (const [lng, lat] of line.coords) {
      if (!isValidLngLat(lng, lat)) continue;
      w = Math.min(w, lng);
      e = Math.max(e, lng);
      s = Math.min(s, lat);
      n = Math.max(n, lat);
    }
  }
  return w === Infinity ? null : [[w, s], [e, n]];
}
