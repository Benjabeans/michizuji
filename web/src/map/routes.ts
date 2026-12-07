/**
 * The trip's own lines as they are drawn over the map (docs/plan.md §9, "Routes on the map"):
 * arrowheads that point the way along a ride or a walk, dots where no way is known, and the
 * plain line a ride within a city becomes when the map is zoomed out. Everything here is plain
 * geometry in screen px, so it is tested without a map; RouteLayer.ts puts it on a canvas.
 *
 * A path on screen is a flat list [x0, y0, x1, y1, …]. Screen y grows downward, so "left of the
 * way it runs" for a path heading (dx, dy) is (dy, -dx).
 */

/** Sizes in CSS px. A ride and a walk share one arrowhead: a ride's is in its line's colour. */
export const MARK = {
  /** Arrowheads sit this far apart along the way. */
  pitch: 8,
  /** Across the way, tail to tail. */
  height: 6,
  /** Along the way, tails to tip. */
  depth: 3,
  stroke: 1.6,
  /** The plain line a local ride becomes when the map is zoomed out past its stations' names. */
  line: 2,
  /** Each way is drawn this far to the left of where it runs, so two directions on one street sit side by side. */
  side: 4,
  /** Dots, where no way is known: how far apart they sit and how wide they are. */
  dotPitch: 8.5,
  dot: 2.5,
  /** The ring at a station where a ride starts or ends. */
  ring: 3.5,
  /** A pointer this close to a line is on it. */
  reach: 7,
} as const;

/** How strongly a line is drawn, 0 to 1. `back` multiplies the others. */
export const ALPHA = { solid: 1, faint: 0.42, preview: 0.45, lifted: 0.8, back: 0.4 } as const;

/** Web Mercator, as a share of the world's width (and height): 0 at the west edge (the north), 1 at the east (the south). */
export function mercX(lng: number): number {
  return (lng + 180) / 360;
}
export function mercY(lat: number): number {
  const s = Math.sin((lat * Math.PI) / 180);
  return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
}

/** px = mercator * s + t on each axis. The map never turns or tilts, so this is all a camera is. */
export interface Camera {
  sx: number;
  tx: number;
  sy: number;
  ty: number;
}

interface Known {
  lng: number;
  lat: number;
  x: number;
  y: number;
}

/** The camera that puts two known spots where the map says they are. They must differ on both axes. */
export function cameraFrom(a: Known, b: Known): Camera {
  const ax = mercX(a.lng);
  const ay = mercY(a.lat);
  const sx = (b.x - a.x) / (mercX(b.lng) - ax);
  const sy = (b.y - a.y) / (mercY(b.lat) - ay);
  return { sx, tx: a.x - ax * sx, sy, ty: a.y - ay * sy };
}

/**
 * A line's points on screen, from its points in Mercator ([mx0, my0, mx1, my1, …]). Points that
 * land within `min` px of the one kept before are left out; that is judged on how far apart they
 * are, never on where they are, so sliding the map keeps the same points and the marks stay put.
 * `into` is an array to fill in place of a new one: the map asks for this on every frame.
 */
export function toScreen(merc: ArrayLike<number>, cam: Camera, min = 0.75, into: number[] = []): number[] {
  const out = into;
  out.length = 0;
  const n = merc.length >> 1;
  let kx = 0;
  let ky = 0;
  for (let i = 0; i < n; i++) {
    const mx = merc[2 * i]!;
    const my = merc[2 * i + 1]!;
    if (i > 0 && i < n - 1 && Math.hypot((mx - kx) * cam.sx, (my - ky) * cam.sy) < min) continue;
    kx = mx;
    ky = my;
    out.push(mx * cam.sx + cam.tx, my * cam.sy + cam.ty);
  }
  return out;
}

/** A box on screen: [left, top, right, bottom]. */
export type Rect = readonly [number, number, number, number];

/**
 * The part of the stretch from (ax, ay) to (bx, by) that lies inside a box, as the two shares
 * of its length where it comes in and goes out (0 at a, 1 at b), or null when none of it does.
 */
export function clipSpan(ax: number, ay: number, bx: number, by: number, box: Rect): [number, number] | null {
  let t0 = 0;
  let t1 = 1;
  const dx = bx - ax;
  const dy = by - ay;
  // Each side of the box in turn: how far along the stretch it is crossed, coming in or going out.
  const sides: [number, number][] = [
    [-dx, ax - box[0]],
    [dx, box[2] - ax],
    [-dy, ay - box[1]],
    [dy, box[3] - ay],
  ];
  for (const [p, q] of sides) {
    if (p === 0) {
      if (q < 0) return null;
      continue;
    }
    const t = q / p;
    if (p < 0) {
      if (t > t1) return null;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return null;
      if (t < t1) t1 = t;
    }
  }
  return [t0, t1];
}

export function lengthOf(pts: readonly number[]): number {
  let sum = 0;
  for (let i = 2; i < pts.length; i += 2) sum += Math.hypot(pts[i]! - pts[i - 2]!, pts[i + 1]! - pts[i - 1]!);
  return sum;
}

/**
 * Evenly spaced spots along a path, centred on it, as [x, y, dx, dy, …]: (dx, dy) is the way the
 * path runs there, one px long. `side` moves each spot that far to the left of the way it runs.
 * A path too short to tell a direction on gets none.
 *
 * With `box`, only the spots on the parts of the path inside it are made, and they are the same
 * spots the whole path would have there. A route can be a hundred thousand px long when the map
 * is zoomed in to a street; this keeps the work to what can be seen.
 */
export function marksAlong(pts: readonly number[], pitch: number, side = 0, box?: Rect): number[] {
  const total = lengthOf(pts);
  if (total < 5 || pitch <= 0) return [];
  // The spots are numbered 0 to `gaps`; spot k sits `first + k * pitch` along the path.
  const gaps = Math.max(0, Math.floor((total - pitch * 0.6) / pitch));
  const first = (total - gaps * pitch) / 2;
  const out: number[] = [];
  let walked = 0;
  let made = -1;
  for (let i = 2; i < pts.length && made < gaps; i += 2) {
    const ax = pts[i - 2]!;
    const ay = pts[i - 1]!;
    const bx = pts[i]!;
    const by = pts[i + 1]!;
    const len = Math.hypot(bx - ax, by - ay);
    if (len === 0) continue;
    // The part of this stretch to put spots on: all of it, or what is inside the box.
    let from = walked;
    let to = walked + len;
    if (box) {
      const span = clipSpan(ax, ay, bx, by, box);
      if (!span) {
        walked += len;
        continue;
      }
      from = walked + span[0] * len;
      to = walked + span[1] * len;
    }
    // A spot that falls where two stretches meet goes to the first of them, once.
    let k = Math.max(made + 1, Math.ceil((from - first) / pitch - 1e-9));
    const until = Math.min(gaps, Math.floor((to - first) / pitch + 1e-9));
    if (k <= until) {
      const dx = (bx - ax) / len;
      const dy = (by - ay) / len;
      for (; k <= until; k++) {
        const t = Math.min(len, Math.max(0, first + k * pitch - walked));
        out.push(ax + dx * t + dy * side, ay + dy * t - dx * side, dx, dy);
      }
      made = until;
    }
    walked += len;
  }
  return out;
}

/** Where a path starts and where it ends, each moved `side` px to the left of the way the path runs there: [x0, y0, x1, y1]. */
export function endsBeside(pts: readonly number[], side: number): [number, number, number, number] {
  const n = pts.length;
  if (n < 4) return [pts[0] ?? 0, pts[1] ?? 0, pts[n - 2] ?? 0, pts[n - 1] ?? 0];
  const out: [number, number, number, number] = [pts[0]!, pts[1]!, pts[n - 2]!, pts[n - 1]!];
  // The first stretch with any length, from each end.
  for (let i = 2; i < n; i += 2) {
    const dx = pts[i]! - pts[i - 2]!;
    const dy = pts[i + 1]! - pts[i - 1]!;
    const len = Math.hypot(dx, dy);
    if (len === 0) continue;
    out[0] += (dy / len) * side;
    out[1] -= (dx / len) * side;
    break;
  }
  for (let i = n - 2; i >= 2; i -= 2) {
    const dx = pts[i]! - pts[i - 2]!;
    const dy = pts[i + 1]! - pts[i - 1]!;
    const len = Math.hypot(dx, dy);
    if (len === 0) continue;
    out[2] += (dy / len) * side;
    out[3] -= (dx / len) * side;
    break;
  }
  return out;
}

/** One arrowhead as three points: a tail, the tip, the other tail. */
export function arrowhead(x: number, y: number, dx: number, dy: number, height: number = MARK.height, depth: number = MARK.depth): [number, number, number, number, number, number] {
  const hx = (dy * height) / 2;
  const hy = (-dx * height) / 2;
  const fx = (dx * depth) / 2;
  const fy = (dy * depth) / 2;
  return [x - fx + hx, y - fy + hy, x + fx, y + fy, x - fx - hx, y - fy - hy];
}

/**
 * How far a spot is from a path, in px: Infinity for a path with no points. With `side`, it is
 * measured to where the path is drawn, that far to the left of the way it runs, so of two ways
 * along one street the nearer is the one whose marks are under the spot.
 */
export function distanceTo(pts: readonly number[], x: number, y: number, side = 0): number {
  if (pts.length < 2) return Infinity;
  if (pts.length < 4) return Math.hypot(pts[0]! - x, pts[1]! - y);
  let best = Infinity;
  for (let i = 2; i < pts.length; i += 2) {
    let ax = pts[i - 2]!;
    let ay = pts[i - 1]!;
    const dx = pts[i]! - ax;
    const dy = pts[i + 1]! - ay;
    const len2 = dx * dx + dy * dy;
    if (side !== 0 && len2 > 0) {
      const len = Math.sqrt(len2);
      ax += (dy / len) * side;
      ay -= (dx / len) * side;
    }
    const t = len2 === 0 ? 0 : Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / len2));
    const d = Math.hypot(ax + dx * t - x, ay + dy * t - y);
    if (d < best) best = d;
  }
  return best;
}

function channels(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1]!, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function luminance([r, g, b]: [number, number, number]): number {
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}
/** The contrast between two colours, 1 (the same) to 21. */
export function contrast(a: string, b: string): number {
  const ca = channels(a);
  const cb = channels(b);
  if (!ca || !cb) return 1;
  const la = luminance(ca);
  const lb = luminance(cb);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/**
 * A line's colour, kept readable as a thin mark on the land: a colour too close to the land (a
 * yellow line on the light map, a navy one on the dark) is mixed toward ink until it stands out.
 * A colour that already does is returned as it is.
 */
export function legible(color: string, land: string, ink: string, min = 1.9): string {
  const from = channels(color);
  const to = channels(ink);
  if (!from || !to) return color;
  let out = color;
  for (let t = 0.1; contrast(out, land) < min && t <= 0.71; t += 0.1) {
    out = `#${from.map((c, i) => Math.round(c + (to[i]! - c) * t).toString(16).padStart(2, '0')).join('')}`;
  }
  return out;
}
