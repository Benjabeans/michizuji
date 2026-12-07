/**
 * Draws the trip's own lines over the map (docs/plan.md §9, "Routes on the map"): a canvas the
 * size of the map, above its picture and below the pins, redrawn with every frame the map draws.
 *
 * It is a canvas and not layers of the map's style because the marks are spaced in screen px:
 * a style's line symbols are spaced in map tiles, so they spread to twice as far apart between
 * one zoom level and the next. Here an arrowhead is the same size and the same distance from
 * its neighbours at every zoom. The geometry is in routes.ts.
 *
 * Zoomed out past where the map names its stations, a ride within a city is a plain line and
 * only the rides between cities keep their arrowheads: at that distance a subway ride is a few
 * crowded marks, and the direction worth showing is the long ride's. A plain line has no
 * direction, so it is drawn on the way itself, and the way there and the way back along one
 * railway line are a single line.
 *
 * Only what is on screen is drawn. Zoomed in to a street, a train ride across the country is
 * millions of px long; its arrowheads are worked out for the part inside the map's frame and
 * nowhere else, so a frame costs the same at every zoom.
 */
import type { Map as MapLibreMap } from 'maplibre-gl';
import { isValidLngLat, linesEqual } from './geometry.ts';
import { ALPHA, MARK, arrowhead, cameraFrom, distanceTo, endsBeside, legible, marksAlong, mercX, mercY, toScreen } from './routes.ts';
import type { Camera, Rect } from './routes.ts';
import { STATION_NAMES_FROM } from './style.ts';
import type { MapPalette } from './style.ts';
import type { MapLine } from './types.ts';

interface Prepared {
  line: MapLine;
  /** Its points in Mercator: [mx0, my0, mx1, my1, …]. */
  merc: Float64Array;
  /** The box around them, in Mercator. */
  box: [number, number, number, number];
  color: string;
  /** Lines are drawn low rank first: what stepped back, the rest, a preview, then the stretch being chosen. */
  rank: number;
  /** Where it was on screen the last time it was drawn, and the box around that. */
  pts: number[];
  on: boolean;
  screen: [number, number, number, number];
  /** Drawn as a plain line just now: a ride within a city, with the map zoomed out. */
  plain: boolean;
}

interface Ring {
  x: number;
  y: number;
  alpha: number;
  name: string;
  group: string;
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const PLATE_H = 16;
const PLATE_PAD = 5;
/** Two rides that meet within this many px share one ring: a change of trains. */
const CHANGE_PX = 14;
/** Marks are made this far past the map's edge, so one half on screen is not cut off. */
const EDGE = 24;

function rankOf(line: MapLine): number {
  return line.front ? 3 : line.strength === 'preview' ? 2 : line.back ? 0 : 1;
}

/** How strongly a line is drawn, 0 to 1. */
export function alphaOf(line: Pick<MapLine, 'strength' | 'back' | 'stretch'>, lifted: string | null): number {
  const own =
    line.strength === 'preview' ? ALPHA.preview : line.strength === 'faint' ? (lifted !== null && line.stretch === lifted ? ALPHA.lifted : ALPHA.faint) : ALPHA.solid;
  return own * (line.back ? ALPHA.back : 1);
}

export class RouteLayer {
  private readonly map: MapLibreMap;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private lines: readonly MapLine[] = [];
  private prepared: Prepared[] = [];
  private palette: MapPalette | null = null;
  private lifted: string | null = null;
  private width = 0;
  private height = 0;
  private font = '';
  /** Whether local rides are plain lines just now: the map is zoomed out past its stations' names. */
  private zoomedOut: boolean | null = null;
  /** What the last drawing was made for: nothing is drawn again until one of these changes. */
  private drawn = '';
  private stale = true;

  constructor(map: MapLibreMap) {
    this.map = map;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'trip-map__routes';
    this.canvas.setAttribute('aria-hidden', 'true');
    // Straight after the map's own picture, so the pins (added later) stay above the lines.
    map.getCanvas().after(this.canvas);
    this.ctx = this.canvas.getContext('2d');
    this.measure();
    map.on('render', this.draw);
    map.on('resize', this.resized);
  }

  /** The map's size is read when it changes, never while drawing: asking for it there makes the browser lay the page out again on every frame. */
  private measure(): void {
    const box = this.map.getContainer();
    this.width = box.clientWidth;
    this.height = box.clientHeight;
  }

  private readonly resized = (): void => {
    this.measure();
    this.draw();
  };

  /** Make the drawing match `lines`. */
  sync(lines: readonly MapLine[], palette: MapPalette, lifted: string | null): void {
    const same = this.palette === palette && linesEqual(lines, this.lines);
    if (same && lifted === this.lifted) return;
    this.lifted = lifted;
    if (!same) {
      this.palette = palette;
      this.lines = lines;
      this.prepared = [];
      for (const line of lines) {
        const coords = line.coords.filter(([lng, lat]) => isValidLngLat(lng, lat));
        if (coords.length < 2) continue;
        const merc = new Float64Array(coords.length * 2);
        const box: Prepared['box'] = [Infinity, Infinity, -Infinity, -Infinity];
        coords.forEach(([lng, lat], i) => {
          const x = mercX(lng);
          const y = mercY(lat);
          merc[2 * i] = x;
          merc[2 * i + 1] = y;
          box[0] = Math.min(box[0], x);
          box[1] = Math.min(box[1], y);
          box[2] = Math.max(box[2], x);
          box[3] = Math.max(box[3], y);
        });
        const color = line.kind === 'ride' ? legible(line.color || palette.route, palette.land, palette.route) : palette.label2;
        this.prepared.push({ line, merc, box, color, rank: rankOf(line), pts: [], on: false, screen: [0, 0, 0, 0], plain: false });
      }
      // A steady sort: lines of one rank keep the order they came in.
      this.prepared.sort((a, b) => a.rank - b.rank);
      // What is drawn, in words, for anything that cannot see a canvas (the browser tests).
      this.canvas.dataset.lines = JSON.stringify(
        this.prepared.map(({ line }) => ({ stretch: line.stretch ?? null, kind: line.kind, as: line.strength ?? 'solid', back: !!line.back, front: !!line.front, local: !!line.local })),
      );
    }
    if (this.width === 0 || this.height === 0) this.measure();
    this.stale = true;
    this.draw();
  }

  /**
   * The stretch whose lines are under a spot of the map, if any: the nearest, and of two as near
   * the one drawn on top. A preview is not there to be pressed.
   */
  hit(x: number, y: number): string | null {
    let found: string | null = null;
    let best: number = MARK.reach;
    for (let i = this.prepared.length - 1; i >= 0; i--) {
      const { line, pts, on, screen, plain } = this.prepared[i]!;
      if (!on || !line.stretch || line.strength === 'preview') continue;
      // Most lines are nowhere near: the box around each says so without walking along it.
      const far = MARK.reach + MARK.side;
      if (x < screen[0] - far || x > screen[2] + far || y < screen[1] - far || y > screen[3] + far) continue;
      const d = distanceTo(pts, x, y, line.kind === 'link' || plain ? 0 : MARK.side);
      if (d < best || (found === null && d <= best)) {
        best = d;
        found = line.stretch;
      }
    }
    return found;
  }

  destroy(): void {
    this.map.off('render', this.draw);
    this.map.off('resize', this.resized);
    this.canvas.remove();
    this.prepared = [];
  }

  private camera(width: number, height: number): Camera {
    // The map never turns or tilts (both are switched off), so two corners say where everything is.
    const a = this.map.unproject([0, 0]);
    const b = this.map.unproject([width, height]);
    return cameraFrom({ lng: a.lng, lat: a.lat, x: 0, y: 0 }, { lng: b.lng, lat: b.lat, x: width, y: height });
  }

  private readonly draw = (): void => {
    const ctx = this.ctx;
    const p = this.palette;
    const { width, height } = this;
    if (!ctx || !p || width === 0 || height === 0) return;
    const ratio = window.devicePixelRatio || 1;
    const cam = this.camera(width, height);
    if (!Number.isFinite(cam.sx) || !Number.isFinite(cam.sy)) return;
    const now = `${width}x${height}@${ratio}|${cam.sx}|${cam.tx}|${cam.sy}|${cam.ty}`;
    if (!this.stale && now === this.drawn) return;
    this.stale = false;
    this.drawn = now;

    if (this.canvas.width !== Math.round(width * ratio) || this.canvas.height !== Math.round(height * ratio)) {
      this.canvas.width = Math.round(width * ratio);
      this.canvas.height = Math.round(height * ratio);
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.miterLimit = 4;
    ctx.lineJoin = 'miter';

    const zoomedOut = this.map.getZoom() < STATION_NAMES_FROM;
    if (zoomedOut !== this.zoomedOut) {
      this.zoomedOut = zoomedOut;
      // In words, like the lines: how a local ride is drawn at this zoom.
      this.canvas.dataset.local = zoomedOut ? 'line' : 'arrows';
    }
    const frame: Rect = [-EDGE, -EDGE, width + EDGE, height + EDGE];
    // Where everything is on screen.
    for (const item of this.prepared) {
      const { line, box: b, screen } = item;
      screen[0] = b[0] * cam.sx + cam.tx;
      screen[1] = b[1] * cam.sy + cam.ty;
      screen[2] = b[2] * cam.sx + cam.tx;
      screen[3] = b[3] * cam.sy + cam.ty;
      // Off screen: nothing to draw, and nothing there to press.
      item.on = screen[2] >= frame[0] && screen[0] <= frame[2] && screen[3] >= frame[1] && screen[1] <= frame[3];
      item.plain = zoomedOut && line.kind === 'ride' && line.local === true;
      if (item.on) toScreen(item.merc, cam, 0.75, item.pts);
    }
    // The plain lines go under everything else.
    if (zoomedOut) this.plainLines(ctx, p);

    const rings: Ring[] = [];
    for (const item of this.prepared) {
      if (!item.on) continue;
      const { line, pts, plain } = item;
      const alpha = alphaOf(line, this.lifted);
      if (line.kind === 'link') {
        this.dots(ctx, marksAlong(pts, MARK.dotPitch, 0, frame), item.color, alpha * 0.9);
        continue;
      }
      // A plain line has no rings: the map shows no stations at this zoom either. The stretch
      // being chosen keeps its own, with their names.
      if (plain && !line.front) continue;
      const marks = plain ? [] : marksAlong(pts, MARK.pitch, MARK.side, frame);
      if (marks.length > 0) {
        const heads = new Path2D();
        for (let i = 0; i < marks.length; i += 4) {
          const [ax, ay, tx, ty, bx, by] = arrowhead(marks[i]!, marks[i + 1]!, marks[i + 2]!, marks[i + 3]!);
          heads.moveTo(ax, ay);
          heads.lineTo(tx, ty);
          heads.lineTo(bx, by);
        }
        // A pale edge under each arrowhead keeps it clear of the map's own lines.
        ctx.lineCap = 'butt';
        ctx.lineWidth = MARK.stroke + 2;
        ctx.strokeStyle = p.land;
        ctx.globalAlpha = alpha * 0.75;
        ctx.stroke(heads);
        ctx.lineWidth = MARK.stroke;
        ctx.strokeStyle = item.color;
        ctx.globalAlpha = alpha;
        ctx.stroke(heads);
      }

      if (line.kind !== 'ride') continue;
      // A ring where the ride is boarded and where it is left; one ring where two rides meet.
      const group = `${line.stretch ?? ''}|${line.strength ?? 'solid'}`;
      const [x0, y0, x1, y1] = endsBeside(pts, plain ? 0 : MARK.side);
      const ends: [number, number, string][] = [
        [x0, y0, line.front ? (line.from ?? '') : ''],
        [x1, y1, line.front ? (line.to ?? '') : ''],
      ];
      for (const [x, y, name] of ends) {
        if (x < frame[0] || x > frame[2] || y < frame[1] || y > frame[3]) continue;
        const last = rings[rings.length - 1];
        if (last && last.group === group && Math.hypot(last.x - x, last.y - y) < CHANGE_PX) {
          last.x = (last.x + x) / 2;
          last.y = (last.y + y) / 2;
          last.name ||= name;
        } else {
          rings.push({ x, y, alpha, name, group });
        }
      }
    }

    ctx.lineWidth = 1.5;
    for (const ring of rings) {
      ctx.globalAlpha = ring.alpha;
      ctx.beginPath();
      ctx.arc(ring.x, ring.y, MARK.ring, 0, Math.PI * 2);
      ctx.fillStyle = p.stationFill;
      ctx.fill();
      ctx.strokeStyle = p.route;
      ctx.stroke();
    }
    this.plates(ctx, rings, width, height, p);
    ctx.globalAlpha = 1;
  };

  /**
   * The rides within a city as plain lines, with the map zoomed out. Each is on the way itself.
   * Lines of one colour and strength are stroked as one shape, so where the way there and the
   * way back run together they are one line, painted once; a stronger line goes over a fainter.
   * A local ride is short at this zoom, so the whole of it is drawn.
   */
  private plainLines(ctx: CanvasRenderingContext2D, p: MapPalette): void {
    const groups = new Map<string, { color: string; alpha: number; shape: Path2D }>();
    for (const item of this.prepared) {
      if (!item.on || !item.plain) continue;
      const alpha = alphaOf(item.line, this.lifted);
      const key = `${item.color}|${alpha}`;
      let group = groups.get(key);
      if (!group) groups.set(key, (group = { color: item.color, alpha, shape: new Path2D() }));
      const pts = item.pts;
      group.shape.moveTo(pts[0]!, pts[1]!);
      for (let i = 2; i < pts.length; i += 2) group.shape.lineTo(pts[i]!, pts[i + 1]!);
    }
    if (groups.size === 0) return;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const { color, alpha, shape } of [...groups.values()].sort((a, b) => a.alpha - b.alpha)) {
      ctx.lineWidth = MARK.line + 2;
      ctx.strokeStyle = p.land;
      ctx.globalAlpha = alpha * 0.75;
      ctx.stroke(shape);
      ctx.lineWidth = MARK.line;
      ctx.strokeStyle = color;
      ctx.globalAlpha = alpha;
      ctx.stroke(shape);
    }
    ctx.lineJoin = 'miter';
  }

  private dots(ctx: CanvasRenderingContext2D, marks: readonly number[], color: string, alpha: number): void {
    ctx.beginPath();
    for (let i = 0; i < marks.length; i += 4) {
      ctx.moveTo(marks[i]!, marks[i + 1]!);
      ctx.lineTo(marks[i]! + 0.01, marks[i + 1]!);
    }
    ctx.lineCap = 'round';
    ctx.lineWidth = MARK.dot;
    ctx.strokeStyle = color;
    ctx.globalAlpha = alpha;
    ctx.stroke();
  }

  /** The names of the stations on the stretch being chosen, each on a small plate beside its ring. */
  private plates(ctx: CanvasRenderingContext2D, rings: readonly Ring[], width: number, height: number, p: MapPalette): void {
    const named = rings.filter((r) => r.name !== '');
    if (named.length === 0) return;
    this.font ||= `600 10.5px ${getComputedStyle(this.map.getContainer()).fontFamily || 'sans-serif'}`;
    ctx.font = this.font;
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 1;
    const placed: Box[] = [];
    const gap = MARK.ring + 5;
    for (const ring of named) {
      const w = Math.ceil(ctx.measureText(ring.name).width) + PLATE_PAD * 2;
      const h = PLATE_H;
      // Right of the ring, else left, below, above: the first that is on the map and clear of the others.
      const tries: Box[] = [
        { x: ring.x + gap, y: ring.y - h / 2, w, h },
        { x: ring.x - gap - w, y: ring.y - h / 2, w, h },
        { x: ring.x - w / 2, y: ring.y + gap, w, h },
        { x: ring.x - w / 2, y: ring.y - gap - h, w, h },
      ];
      const fits = (b: Box) => b.x >= 2 && b.y >= 2 && b.x + b.w <= width - 2 && b.y + b.h <= height - 2 && !placed.some((o) => b.x < o.x + o.w + 2 && o.x < b.x + b.w + 2 && b.y < o.y + o.h + 2 && o.y < b.y + b.h + 2);
      const at = tries.find(fits) ?? tries[0]!;
      placed.push(at);
      const x = Math.round(at.x) + 0.5;
      const y = Math.round(at.y) + 0.5;
      ctx.globalAlpha = 1;
      ctx.fillStyle = p.stationFill;
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = p.label2;
      ctx.strokeRect(x, y, w, h);
      ctx.fillStyle = p.label;
      ctx.fillText(ring.name, x + PLATE_PAD, y + h / 2 + 0.5);
    }
  }
}
