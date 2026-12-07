/**
 * Which pins join into one mark, and how that mark is laid out (docs/plan.md §9, "Pins that
 * overlap"). Pins whose squares would touch on screen are joined into a block of tiles, in the
 * map's own order; inside a block, the pins that show the same thing (the same number) are one
 * tile. A mark that comes out as a single tile is drawn as a pin.
 *
 * All of it follows from where the stops are and how far the map is zoomed in, never from where
 * the map has been slid to, so sliding the map changes nothing. It is plain arithmetic, tested
 * without a map; pins.ts puts it on the page.
 */
import { mercX, mercY } from './routes.ts';
import type { MapStop } from './types.ts';

/** A pin's side, in CSS px. */
export const PIN = 22;
/** Marks that would sit closer together than this are joined. */
export const JOIN_GAP = 2;
/** The most places a block has. With more tiles than that, its last place says how many more there are. */
export const BLOCK_MAX = 12;
/** The ink edge round a block, and the ink line between its tiles. */
export const BLOCK_EDGE = 1.5;
export const TILE_GAP = 1;

export interface TileSize {
  w: number;
  h: number;
}
/** A tile is a pin without an edge of its own: the block's edge and the lines between tiles stand in for it. */
export const TILE: TileSize = { w: 21, h: 21 };
/** On a touch screen a tile has to be hit with a finger. */
export const TILE_TOUCH: TileSize = { w: 29, h: 29 };

/** A stop as the layout sees it: where it is (Web Mercator, as shares of the world) and what its pin shows. */
export interface Spot {
  id: string;
  x: number;
  y: number;
  /** Pins with the same face are one tile when they are in one block. */
  face: string;
}

export function toSpot(id: string, lng: number, lat: number, face: string): Spot {
  return { id, x: mercX(lng), y: mercY(lat), face };
}

/**
 * What a pin shows, as far as telling pins apart goes: its number (the stop's place in the day,
 * or the day's in the trip, so a stop and its backup share one), or which kind of blank pin it is.
 */
export function faceOf(stop: Pick<MapStop, 'n' | 'state'>): string {
  if (stop.state === 'candidate') return 'candidate';
  return stop.n === null ? 'blank' : `n${stop.n}`;
}

/** Back from Web Mercator shares to degrees. */
export function lngOf(x: number): number {
  return x * 360 - 180;
}
export function latOf(y: number): number {
  return (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI;
}

export interface Tile {
  /** The stops it stands for, in the map's order: one, or several that show the same thing. */
  ids: string[];
  /** Its middle, in px from the middle of the mark. */
  x: number;
  y: number;
  /** Where each of its stops really is, in px from the middle of the mark: [x0, y0, x1, y1, …]. */
  at: number[];
}

export interface Mark {
  /** Which stops are in it and how they share tiles: two marks with one key are the same mark. */
  key: string;
  /** Every stop in it, in the map's order. */
  ids: string[];
  /** Its middle, the middle of its stops, in Web Mercator shares. */
  x: number;
  y: number;
  /** Its size on screen, in CSS px. */
  w: number;
  h: number;
  /** One tile is a pin. More are a block, `cols` to a row. */
  tiles: Tile[];
  cols: number;
  /** A block with more tiles than it has places: the tiles left out, behind its last place. `count` is how many tiles. */
  more: (Tile & { count: number }) | null;
  /** Places in the block's last row that nothing fills. */
  empty: number;
}

/** How many tiles to a row: up to four side by side, then three or four, whichever leaves fewer places empty. */
export function colsFor(places: number): number {
  if (places <= 4) return Math.max(1, places);
  const left3 = (3 - (places % 3)) % 3;
  const left4 = (4 - (places % 4)) % 4;
  return left3 < left4 ? 3 : 4;
}

/** The room a mark of so many tiles takes. */
export function shapeOf(tiles: number, tile: TileSize = TILE): { cols: number; rows: number; w: number; h: number } {
  if (tiles <= 1) return { cols: 1, rows: 1, w: PIN, h: PIN };
  const places = Math.min(tiles, BLOCK_MAX);
  const cols = colsFor(places);
  const rows = Math.ceil(places / cols);
  return {
    cols,
    rows,
    w: cols * tile.w + (cols - 1) * TILE_GAP + 2 * BLOCK_EDGE,
    h: rows * tile.h + (rows - 1) * TILE_GAP + 2 * BLOCK_EDGE,
  };
}

interface Group {
  /** Indexes into the spots, kept in order. */
  members: number[];
  faces: Set<string>;
  /** Sums of the members' places, in px. */
  sx: number;
  sy: number;
  l: number;
  t: number;
  r: number;
  b: number;
}

/**
 * The marks for these stops at a zoom. Any two marks that would touch are joined, and again,
 * until none do: a joined mark is bigger than a pin and sits in the middle of its stops, so it
 * can reach marks that neither of its parts did.
 */
export function layoutMarks(spots: readonly Spot[], zoom: number, tile: TileSize = TILE): Mark[] {
  // MapLibre's world is 512 px across at zoom 0.
  const world = 512 * 2 ** zoom;
  const px = spots.map((s) => s.x * world);
  const py = spots.map((s) => s.y * world);

  const settle = (g: Group): Group => {
    const { w, h } = shapeOf(g.faces.size, tile);
    const cx = g.sx / g.members.length;
    const cy = g.sy / g.members.length;
    g.l = cx - w / 2;
    g.t = cy - h / 2;
    g.r = cx + w / 2;
    g.b = cy + h / 2;
    return g;
  };
  const groups: Group[] = spots.map((s, i) => settle({ members: [i], faces: new Set([s.face]), sx: px[i]!, sy: py[i]!, l: 0, t: 0, r: 0, b: 0 }));

  for (let again = true; again; ) {
    again = false;
    for (let i = 0; i < groups.length; i++) {
      const a = groups[i]!;
      for (let j = i + 1; j < groups.length; j++) {
        const b = groups[j]!;
        if (a.l >= b.r + JOIN_GAP || b.l >= a.r + JOIN_GAP || a.t >= b.b + JOIN_GAP || b.t >= a.b + JOIN_GAP) continue;
        for (const m of b.members) a.members.push(m);
        for (const f of b.faces) a.faces.add(f);
        a.sx += b.sx;
        a.sy += b.sy;
        settle(a);
        groups.splice(j, 1);
        j--;
        again = true;
      }
    }
  }

  const marks = groups.map((g) => {
    g.members.sort((p, q) => p - q);
    return markOf(g, spots, px, py, world, tile);
  });
  // In the map's order, by the first stop in each.
  return marks.sort((p, q) => p.first - q.first).map(({ mark }) => mark);
}

function markOf(g: Group, spots: readonly Spot[], px: readonly number[], py: readonly number[], world: number, tile: TileSize): { first: number; mark: Mark } {
  const cx = g.sx / g.members.length;
  const cy = g.sy / g.members.length;
  // One tile for each face, where its first stop comes in the order.
  const byFace = new Map<string, Tile>();
  for (const m of g.members) {
    const spot = spots[m]!;
    let t = byFace.get(spot.face);
    if (!t) {
      t = { ids: [], x: 0, y: 0, at: [] };
      byFace.set(spot.face, t);
    }
    t.ids.push(spot.id);
    t.at.push(px[m]! - cx, py[m]! - cy);
  }
  const all = [...byFace.values()];
  const { cols, rows, w, h } = shapeOf(all.length, tile);
  const seat = (t: Tile, place: number): Tile => {
    if (all.length > 1) {
      t.x = -w / 2 + BLOCK_EDGE + (place % cols) * (tile.w + TILE_GAP) + tile.w / 2;
      t.y = -h / 2 + BLOCK_EDGE + Math.floor(place / cols) * (tile.h + TILE_GAP) + tile.h / 2;
    }
    return t;
  };
  const over = all.length > BLOCK_MAX;
  const tiles = (over ? all.slice(0, BLOCK_MAX - 1) : all).map(seat);
  let more: Mark['more'] = null;
  if (over) {
    const rest = all.slice(BLOCK_MAX - 1);
    more = { ...seat({ ids: rest.flatMap((t) => t.ids), x: 0, y: 0, at: rest.flatMap((t) => t.at) }, BLOCK_MAX - 1), count: rest.length };
  }
  const places = tiles.length + (more ? 1 : 0);
  const mark: Mark = {
    key: `${tiles.map((t) => t.ids.join('\u0001')).join('\u0002')}${more ? `\u0003${more.ids.join('\u0001')}` : ''}`,
    ids: g.members.map((m) => spots[m]!.id),
    x: cx / world,
    y: cy / world,
    w,
    h,
    tiles,
    cols,
    more,
    empty: places > 1 ? cols * rows - places : 0,
  };
  return { first: g.members[0]!, mark };
}
