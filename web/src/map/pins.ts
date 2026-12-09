// Imperative pin layer. The stops are laid out as marks (marks.ts): a pin for a stop on its own,
// a block of tiles for stops whose pins would overlap, with the stops that share a number as one
// tile. Each mark is one MapLibre Marker, and each pin or tile in it is a real <button>. Marks
// are diffed by what is in them; DOM writes happen only for values that changed.
import { Marker, type Map as MapLibreMap } from 'maplibre-gl';
import { isValidLngLat, pinZIndex, tileLabel } from './geometry.ts';
import { TILE, TILE_TOUCH, faceOf, latOf, layoutMarks, lngOf, toSpot } from './marks.ts';
import type { Mark, Spot, Tile, TileSize } from './marks.ts';
import type { MapStop } from './types.ts';

/** Pointer travel (px) between press and release above which a "click" was really a drag. */
const DRAG_TOLERANCE = 4;
/** Half the selected pin's size (26 px), for what floats beside it. */
const SELECTED_HALF = 13;
/** The colours a pin's strip shows at most, when it stands for stops of several. */
const STRIP_MAX = 3;
const SVG_NS = 'http://www.w3.org/2000/svg';

interface TileEntry {
  el: HTMLButtonElement;
  ids: string[];
  label: string;
  text: string;
  state: string;
  strip: string;
  many: number;
  pressed: boolean | null;
  describedBy: string | null;
  carry: boolean;
}

/** The hairline from a tile to where one of its stops really is, and the dot there. */
interface Lead {
  id: string;
  /** Which of the mark's buttons it runs from: a tile, or the last place ("+4") after them. */
  tile: number;
  g: SVGGElement;
  line: SVGLineElement;
  dot: SVGCircleElement;
  paint: string;
  on: boolean;
  hot: boolean;
}

interface MarkEntry {
  mark: Mark;
  marker: Marker;
  el: HTMLDivElement;
  block: boolean;
  lng: number;
  lat: number;
  tiles: TileEntry[];
  more: HTMLButtonElement | null;
  moreHolds: boolean;
  leads: Lead[];
  /** The layout the leads were last drawn for. */
  drawn: Mark | null;
  /** The button the pointer is over, and the one with the keyboard's focus: indexes as in `Lead.tile`, -1 for none. */
  pointed: number;
  focused: number;
  z: number;
  label: string;
}

export interface PinLayerOptions {
  onPick: (id: string) => void;
  onEscape: () => void;
  /** A block's last place ("+4") was pressed: these stops want a closer look, to come apart. */
  onOpen: (ids: string[]) => void;
  /** The marks were made over: pins joined or came apart, or the stops changed. */
  onArrange?: () => void;
  /** A pin that can be carried was pressed. True when the press is taken for that: the map does not pan with it. */
  onCarry?: (id: string, press: PointerEvent, pin: HTMLElement) => boolean;
  /**
   * A pin was right-clicked, or the Menu key pressed on it: the stops it stands for, and where
   * in the window a menu for them opens. True when a menu is shown: the browser's is then left out.
   */
  onMenu?: (ids: string[], at: { x: number; y: number }, pin: HTMLElement, keys: boolean) => boolean;
}

/**
 * Where a menu asked for on a pin opens: at the pointer. Asked for with the keyboard there is
 * no pointer in it (browsers put that event wherever they like), so it opens under the pin.
 */
function menuPoint(e: MouseEvent, pin: HTMLElement): { x: number; y: number } {
  const box = pin.getBoundingClientRect();
  const over = e.clientX >= box.left - 2 && e.clientX <= box.right + 2 && e.clientY >= box.top - 2 && e.clientY <= box.bottom + 2;
  return over ? { x: e.clientX, y: e.clientY } : { x: box.left + box.width / 2, y: box.bottom };
}

/** Where a stop's mark is and how much room it takes, for what floats beside it. */
export interface PinFrame {
  lng: number;
  lat: number;
  halfW: number;
  halfH: number;
}

function touchScreen(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches === true;
}

export class PinLayer {
  private readonly map: MapLibreMap;
  private readonly opts: PinLayerOptions;
  private readonly size: TileSize;
  private readonly stops = new Map<string, MapStop>();
  private spots: Spot[] = [];
  private selectedId: string | null = null;
  private tipId: string | null = null;
  /** The marks on the map, by key, and the mark each stop is in. */
  private readonly marks = new Map<string, MarkEntry>();
  private readonly byStop = new Map<string, MarkEntry>();
  /** The zoom the marks were last laid out for. */
  private zoom = NaN;

  constructor(map: MapLibreMap, opts: PinLayerOptions) {
    this.map = map;
    this.opts = opts;
    this.size = touchScreen() ? TILE_TOUCH : TILE;
    // Zooming changes which pins overlap. Sliding the map does not.
    map.on('move', this.onMove);
  }

  /** Add, update and remove marks so the map matches `stops`. */
  sync(stops: readonly MapStop[], selectedId: string | null, tipId: string | null): void {
    this.stops.clear();
    const spots: Spot[] = [];
    for (const stop of stops) {
      if (this.stops.has(stop.id) || !isValidLngLat(stop.lng, stop.lat)) continue;
      this.stops.set(stop.id, stop);
      spots.push(toSpot(stop.id, stop.lng, stop.lat, faceOf(stop)));
    }
    this.spots = spots;
    this.selectedId = selectedId;
    this.tipId = tipId;
    this.arrange(true);
  }

  /** The button that stands for a stop: its pin, its tile, or the block's last place when it has no tile. */
  element(id: string): HTMLButtonElement | null {
    const entry = this.byStop.get(id);
    if (!entry) return null;
    return entry.tiles.find((t) => t.ids.includes(id))?.el ?? entry.more;
  }

  /** Where the mark holding a stop is, and half its size. A pin on its own is given the room it takes when selected. */
  frame(id: string): PinFrame | null {
    const entry = this.byStop.get(id);
    if (!entry) return null;
    const { lng, lat, block, mark } = entry;
    return block ? { lng, lat, halfW: mark.w / 2, halfH: mark.h / 2 } : { lng, lat, halfW: SELECTED_HALF, halfH: SELECTED_HALF };
  }

  /** The stops that share a pin with this one, itself included, in order. Empty when it has a pin to itself. */
  together(id: string | null): string[] {
    if (id === null) return [];
    const tile = this.byStop.get(id)?.tiles.find((t) => t.ids.includes(id));
    return tile && tile.ids.length > 1 ? tile.ids : [];
  }

  destroy(): void {
    this.map.off('move', this.onMove);
    for (const entry of this.marks.values()) entry.marker.remove();
    this.marks.clear();
    this.byStop.clear();
    this.stops.clear();
    this.spots = [];
  }

  private readonly onMove = (): void => {
    if (this.map.getZoom() !== this.zoom) this.arrange(false);
  };

  /**
   * Lay the stops out for the zoom the map is at and make the page match. `repaint`: the stops or
   * the selection may have changed, so every pin is looked over; without it only new marks are.
   */
  private arrange(repaint: boolean): void {
    this.zoom = this.map.getZoom();
    const layout = layoutMarks(this.spots, this.zoom, this.size);
    const focused = this.focusedStop();
    const keys: string[] = [];
    let changed = false;
    for (const mark of layout) {
      keys.push(mark.key);
      let entry = this.marks.get(mark.key);
      if (!entry) {
        entry = this.create(mark);
        this.marks.set(mark.key, entry);
        changed = true;
        this.paint(entry);
        continue;
      }
      entry.mark = mark;
      this.place(entry);
      if (repaint) this.paint(entry);
      else this.lead(entry);
    }
    if (this.marks.size !== keys.length) {
      const live = new Set(keys);
      for (const [key, entry] of this.marks) {
        if (live.has(key)) continue;
        entry.marker.remove();
        this.marks.delete(key);
      }
      changed = true;
    }
    if (changed) {
      this.byStop.clear();
      for (const entry of this.marks.values()) for (const id of entry.mark.ids) this.byStop.set(id, entry);
      // Keep DOM order = the map's order, so Tab walks the pins 1, 2, 3 … Only marks out of
      // place are moved.
      const parent = this.map.getCanvasContainer();
      let next: Element | null = null;
      for (let i = keys.length - 1; i >= 0; i--) {
        const el = this.marks.get(keys[i]!)!.el;
        if (el.nextElementSibling !== next) parent.insertBefore(el, next);
        next = el;
      }
      // A pin that was remade or moved while it had the keyboard's focus keeps it.
      if (focused !== null && this.focusedStop() !== focused) this.element(focused)?.focus({ preventScroll: true });
    }
    if (changed || repaint) this.opts.onArrange?.();
  }

  /** The stop whose pin has the keyboard's focus, if one of ours does. */
  private focusedStop(): string | null {
    const active = typeof document === 'undefined' ? null : document.activeElement;
    if (!(active instanceof HTMLElement) || !active.classList.contains('trip-map__pin')) return null;
    if (!this.map.getCanvasContainer().contains(active)) return null;
    return active.dataset.pinId ?? null;
  }

  private centre(mark: Mark): [number, number] {
    // A stop on its own sits exactly where it is, with no arithmetic in between.
    const only = mark.ids.length === 1 ? this.stops.get(mark.ids[0]!) : undefined;
    return only ? [only.lng, only.lat] : [lngOf(mark.x), latOf(mark.y)];
  }

  private place(entry: MarkEntry): void {
    const [lng, lat] = this.centre(entry.mark);
    if (entry.lng === lng && entry.lat === lat) return;
    entry.lng = lng;
    entry.lat = lat;
    entry.marker.setLngLat([lng, lat]);
  }

  private create(mark: Mark): MarkEntry {
    const el = document.createElement('div');
    el.className = 'trip-map__mark';
    const block = mark.tiles.length + (mark.more ? 1 : 0) > 1;
    if (block) {
      el.classList.add('trip-map__block');
      el.setAttribute('role', 'group');
      el.style.setProperty('--cols', String(mark.cols));
      el.style.setProperty('--tile-w', `${this.size.w}px`);
      el.style.setProperty('--tile-h', `${this.size.h}px`);
    }

    const tiles: TileEntry[] = mark.tiles.map((tile) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'trip-map__pin';
      button.dataset.pinId = tile.ids[0]!;
      el.appendChild(button);
      return { el: button, ids: tile.ids, label: '', text: '', state: '', strip: '', many: 0, pressed: null, describedBy: null, carry: false };
    });
    let more: HTMLButtonElement | null = null;
    if (mark.more) {
      more = document.createElement('button');
      more.type = 'button';
      more.className = 'trip-map__pin trip-map__more';
      more.textContent = `+${mark.more.count}`;
      more.setAttribute('aria-label', `${mark.more.count} more ${mark.more.count === 1 ? 'pin' : 'pins'} here. Zoom in to see them.`);
      el.appendChild(more);
    }
    for (let i = 0; i < mark.empty; i++) {
      const slot = document.createElement('span');
      slot.className = 'trip-map__slot';
      slot.setAttribute('aria-hidden', 'true');
      el.appendChild(slot);
    }

    // Where each stop really is: only a mark of several stops has anything to say about that.
    const leads: Lead[] = [];
    if (mark.ids.length > 1) {
      const svg = document.createElementNS(SVG_NS, 'svg');
      svg.setAttribute('class', 'trip-map__leads');
      svg.setAttribute('aria-hidden', 'true');
      const each = (tile: Tile, at: number) => {
        for (const id of tile.ids) {
          const g = document.createElementNS(SVG_NS, 'g');
          const line = document.createElementNS(SVG_NS, 'line');
          const dot = document.createElementNS(SVG_NS, 'circle');
          dot.setAttribute('r', '2.5');
          g.append(line, dot);
          svg.appendChild(g);
          leads.push({ id, tile: at, g, line, dot, paint: '', on: false, hot: false });
        }
      };
      mark.tiles.forEach(each);
      if (mark.more) each(mark.more, mark.tiles.length);
      el.appendChild(svg);
    }

    const [lng, lat] = this.centre(mark);
    // A pin is centred on its stop: its sides are even numbers of px, at rest and selected. A
    // block is hung by its corner, half its size up and left, and MapLibre rounds that to whole
    // px: the browser draws a 1.5 px edge as 1 px on a plain screen, which makes the block an
    // odd number of px across, and centring that would set every line in it on a half px.
    const marker = block ? new Marker({ element: el, anchor: 'top-left', offset: [-mark.w / 2, -mark.h / 2] }) : new Marker({ element: el, anchor: 'center' });
    marker.setLngLat([lng, lat]).addTo(this.map);
    const entry: MarkEntry = { mark, marker, el, block, lng, lat, tiles, more, moreHolds: false, leads, drawn: null, pointed: -1, focused: -1, z: -1, label: '' };

    let down: { x: number; y: number } | null = null;
    /** The press now down is carrying a pin off the map. */
    let carried = false;
    el.addEventListener('pointerdown', (e) => {
      down = { x: e.clientX, y: e.clientY };
      carried = false;
      const button = e.target instanceof Element ? e.target.closest<HTMLElement>('.trip-map__pin') : null;
      const tile = button ? tiles.find((t) => t.el === button) : undefined;
      if (button && tile?.carry && this.opts.onCarry) carried = this.opts.onCarry(tile.ids[0]!, e, button);
    });
    // The map pans from a press anywhere on it, a pin included: it hears the press as it
    // passes up from here. Not one that is carrying the pin away.
    el.addEventListener('mousedown', (e) => {
      if (carried) e.stopPropagation();
    });
    el.addEventListener('click', (e) => {
      // Keep the map from treating this as a click on the bare map.
      e.stopPropagation();
      // detail === 0: activated from the keyboard (Enter or Space).
      const moved = e.detail !== 0 && down !== null && Math.hypot(e.clientX - down.x, e.clientY - down.y) > DRAG_TOLERANCE;
      down = null;
      if (moved) return; // the map was dragged with the pointer starting on this mark
      const button = e.target instanceof Element ? e.target.closest('.trip-map__pin') : null;
      if (button) this.press(entry, button);
    });
    // A double click on a pin selects it; it should not also zoom the map.
    el.addEventListener('dblclick', (e) => e.stopPropagation());
    // A right-click on a pin is about the pin, not the spot of map under it.
    el.addEventListener('contextmenu', (e) => {
      const button = e.target instanceof Element ? e.target.closest<HTMLElement>('.trip-map__pin') : null;
      if (!button) return;
      const ids = button === more ? entry.mark.more?.ids : tiles.find((t) => t.el === button)?.ids;
      if (!ids || ids.length === 0 || !this.opts.onMenu?.(ids.slice(), menuPoint(e, button), button, false)) return;
      e.preventDefault();
      e.stopPropagation();
    });
    el.addEventListener('keydown', (e) => {
      // The Menu key, or Shift+F10, on a pin asks for its menu. Not every system turns those
      // into a right-click of its own (macOS has neither), so the pin does.
      if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
        const button = e.target instanceof Element ? e.target.closest<HTMLElement>('.trip-map__pin') : null;
        const ids = button === more ? entry.mark.more?.ids : tiles.find((t) => t.el === button)?.ids;
        if (!button || !ids || ids.length === 0) return;
        const box = button.getBoundingClientRect();
        if (!this.opts.onMenu?.(ids.slice(), { x: box.left + box.width / 2, y: box.bottom }, button, true)) return;
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (e.key !== 'Escape' || !(e.target instanceof Element) || e.target.getAttribute('aria-pressed') !== 'true') return;
      e.stopPropagation();
      this.opts.onEscape();
    });
    if (leads.length > 0) {
      // Which button an event is on: a tile, the last place after them, or none (-1).
      const buttonAt = (target: EventTarget | null): number => {
        const button = target instanceof Element ? target.closest('.trip-map__pin') : null;
        if (!button) return -1;
        return button === more ? tiles.length : tiles.findIndex((t) => t.el === button);
      };
      el.addEventListener('pointerover', (e) => {
        // The hairline between two tiles is no tile: crossing it changes nothing.
        const at = buttonAt(e.target);
        if (at < 0 || at === entry.pointed) return;
        entry.pointed = at;
        this.light(entry);
      });
      el.addEventListener('pointerleave', () => {
        entry.pointed = -1;
        this.light(entry);
      });
      el.addEventListener('focusin', (e) => {
        entry.focused = buttonAt(e.target);
        this.light(entry);
      });
      el.addEventListener('focusout', () => {
        entry.focused = -1;
        this.light(entry);
      });
    }
    return entry;
  }

  /**
   * The pin nearest a point in the window, when one is within `slop` px of it: a right-click
   * that just misses a pin is meant for the pin.
   */
  near(x: number, y: number, slop: number): { ids: string[]; pin: HTMLElement } | null {
    let found: { ids: string[]; pin: HTMLElement } | null = null;
    let least = slop;
    for (const entry of this.marks.values()) {
      const buttons: [HTMLElement, readonly string[]][] = entry.tiles.map((t) => [t.el, t.ids]);
      if (entry.more && entry.mark.more) buttons.push([entry.more, entry.mark.more.ids]);
      for (const [pin, ids] of buttons) {
        const box = pin.getBoundingClientRect();
        const off = Math.hypot(Math.max(box.left - x, 0, x - box.right), Math.max(box.top - y, 0, y - box.bottom));
        if (off > least) continue;
        least = off;
        found = { ids: ids.slice(), pin };
      }
    }
    return found;
  }

  /** Show where the stops of the pin being pointed at are (the pin with the keyboard's focus, when none is). */
  private light(entry: MarkEntry): void {
    const hot = entry.pointed >= 0 ? entry.pointed : entry.focused;
    entry.el.toggleAttribute('data-lit', hot >= 0);
    for (const lead of entry.leads) {
      const on = lead.tile === hot;
      if (lead.hot === on) continue;
      lead.hot = on;
      lead.g.toggleAttribute('data-hot', on);
    }
    this.lead(entry);
  }

  /** A pin or a tile was pressed. */
  private press(entry: MarkEntry, button: Element): void {
    if (button === entry.more) {
      this.opts.onOpen(entry.mark.ids.slice());
      return;
    }
    const tile = entry.tiles.find((t) => t.el === button);
    if (!tile) return;
    // A pin that stands for several stops gives the first of them, and on each further press the next.
    const at = this.selectedId === null ? -1 : tile.ids.indexOf(this.selectedId);
    this.opts.onPick(tile.ids[(at + 1) % tile.ids.length]!);
  }

  /** Make a mark's pins say what their stops are now. */
  private paint(entry: MarkEntry): void {
    const { el, mark } = entry;
    let z = 0;
    for (const tile of entry.tiles) {
      const stops = tile.ids.map((id) => this.stops.get(id)).filter((s): s is MapStop => s !== undefined);
      const first = stops[0];
      if (!first) continue;
      const button = tile.el;
      const label = tileLabel(stops);
      if (tile.label !== label) {
        tile.label = label;
        button.setAttribute('aria-label', label);
      }
      const text = first.state === 'candidate' || first.n === null ? '' : String(first.n);
      if (tile.text !== text) {
        tile.text = text;
        button.textContent = text;
        button.dataset.digits = String(text.length);
      }
      // Only a pin that is one stop can be carried: a tile of several is no one thing to pick up.
      const carry = stops.length === 1 && first.carry === true;
      if (tile.carry !== carry) {
        tile.carry = carry;
        button.toggleAttribute('data-carry', carry);
      }
      // A stop and its backup in one pin look like the stop.
      const state = stops.some((s) => s.state === 'placed') ? 'placed' : first.state;
      if (tile.state !== state) {
        tile.state = state;
        button.dataset.state = state;
      }
      const paints: string[] = [];
      for (const s of stops) if (!paints.includes(s.paint) && paints.length < STRIP_MAX) paints.push(s.paint);
      const strip = paints.join('|');
      if (tile.strip !== strip) {
        tile.strip = strip;
        button.style.setProperty('--pin-paint', paints[0]!);
        if (paints.length > 1) {
          // Its stops' colours share the strip, top to bottom in order.
          const share = 100 / paints.length;
          const bands = paints.map((p, i) => `${p} ${(i * share).toFixed(2)}% ${((i + 1) * share).toFixed(2)}%`);
          button.style.setProperty('--pin-strip', `linear-gradient(to bottom, ${bands.join(', ')})`);
          button.dataset.strip = String(paints.length);
        } else {
          button.style.removeProperty('--pin-strip');
          delete button.dataset.strip;
        }
      }
      if (tile.many !== stops.length) {
        tile.many = stops.length;
        if (stops.length > 1) button.dataset.many = String(stops.length);
        else delete button.dataset.many;
      }
      const pressed = this.selectedId !== null && tile.ids.includes(this.selectedId);
      if (tile.pressed !== pressed) {
        tile.pressed = pressed;
        button.setAttribute('aria-pressed', pressed ? 'true' : 'false');
      }
      const describedBy = pressed ? this.tipId : null;
      if (tile.describedBy !== describedBy) {
        tile.describedBy = describedBy;
        if (describedBy) button.setAttribute('aria-describedby', describedBy);
        else button.removeAttribute('aria-describedby');
      }
      for (const s of stops) z = Math.max(z, pinZIndex(s, s.id === this.selectedId));
    }
    if (entry.more && mark.more) {
      for (const id of mark.more.ids) {
        const s = this.stops.get(id);
        if (s) z = Math.max(z, pinZIndex(s, id === this.selectedId));
      }
      // The selected stop is one of those behind it.
      const holds = this.selectedId !== null && mark.more.ids.includes(this.selectedId);
      if (entry.moreHolds !== holds) {
        entry.moreHolds = holds;
        entry.more.toggleAttribute('data-holds', holds);
      }
    }
    if (entry.z !== z) {
      entry.z = z;
      el.style.setProperty('--pin-z', String(z));
    }
    if (entry.block) {
      const label = `${mark.ids.length} stops close together`;
      if (entry.label !== label) {
        entry.label = label;
        el.setAttribute('aria-label', label);
      }
    }
    for (const lead of entry.leads) {
      const paint = this.stops.get(lead.id)?.paint ?? '';
      if (lead.paint !== paint) {
        lead.paint = paint;
        lead.dot.style.fill = paint;
      }
      const on = lead.id === this.selectedId;
      if (lead.on !== on) {
        lead.on = on;
        lead.g.toggleAttribute('data-on', on);
      }
    }
    this.lead(entry);
  }

  /**
   * Draw a mark's leads for the layout it has now. They move with every step of a zoom, so they
   * are drawn only while some of them show: one of its pins is pointed at or has the focus, or
   * it holds the selected stop.
   */
  private lead(entry: MarkEntry): void {
    if (entry.leads.length === 0 || entry.drawn === entry.mark) return;
    if (entry.pointed < 0 && entry.focused < 0 && !entry.leads.some((l) => l.on)) return;
    entry.drawn = entry.mark;
    let k = 0;
    const each = (tile: Tile) => {
      for (let i = 0; i < tile.ids.length; i++) {
        const lead = entry.leads[k++];
        if (!lead) return;
        const x = tile.at[2 * i]!.toFixed(1);
        const y = tile.at[2 * i + 1]!.toFixed(1);
        lead.line.setAttribute('x1', tile.x.toFixed(1));
        lead.line.setAttribute('y1', tile.y.toFixed(1));
        lead.line.setAttribute('x2', x);
        lead.line.setAttribute('y2', y);
        lead.dot.setAttribute('cx', x);
        lead.dot.setAttribute('cy', y);
      }
    };
    entry.mark.tiles.forEach(each);
    if (entry.mark.more) each(entry.mark.more);
  }
}
