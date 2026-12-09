// The tests run without a page, so what dragStart reads of one is played by small stand-ins:
// an element that knows its tag, its attributes and what it is inside, and a window that
// keeps the listeners put on it. What happens once a drag is under way is in the e2e suite.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dragStart, placeChip } from './drag.ts';
import type { DragItem } from './drag.ts';

/** Just enough of an element for deciding whether a press starts a drag. */
class Node {
  readonly tag: string;
  readonly attrs: Record<string, string>;
  readonly parent: Node | null;

  constructor(tag: string, attrs: Record<string, string> = {}, parent: Node | null = null) {
    this.tag = tag;
    this.attrs = attrs;
    this.parent = parent;
  }

  /** Tags, `[attr]` and `[attr="value"]`, in a list split by commas. */
  matches(selector: string): boolean {
    return selector.split(',').some((part) => {
      const one = part.trim();
      const attr = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(one);
      if (attr) return attr[2] === undefined ? attr[1]! in this.attrs : this.attrs[attr[1]!] === attr[2];
      return one === this.tag;
    });
  }

  closest(selector: string): Node | null {
    for (let at: Node | null = this; at; at = at.parent) if (at.matches(selector)) return at;
    return null;
  }
}

type Press = Parameters<typeof dragStart>[0];
const asElement = (node: Node) => node as unknown as HTMLElement;
/** A press of the main mouse button on `target`, heard on `heardOn` (the element the listener is on). */
const press = (target: Node, heardOn: Node = target, over: Partial<Press> = {}): Press =>
  ({ button: 0, isPrimary: true, pointerType: 'mouse', pointerId: 1, clientX: 100, clientY: 100, target, currentTarget: heardOn, ...over }) as unknown as Press;

const EVENT: DragItem = { kind: 'event', id: 'a' };
const PLACE: DragItem = { kind: 'place', id: 'p' };

/** The listeners on the window, by type. */
let listening: Map<string, (e: unknown) => void>;

beforeEach(() => {
  listening = new Map();
  vi.stubGlobal('window', {
    addEventListener: (type: string, fn: (e: unknown) => void) => void listening.set(type, fn),
    removeEventListener: (type: string) => void listening.delete(type),
  });
  vi.stubGlobal('cancelAnimationFrame', () => {});
});

afterEach(() => {
  // Lets go of any press still down, so the next test starts with none.
  listening.get('pointercancel')?.({ pointerId: 1 });
  vi.unstubAllGlobals();
});

describe('dragStart: whether a press may start a drag', () => {
  const row = new Node('div', { 'data-drop-item': 'a' });

  it('takes a press of the mouse on a row and follows the pointer, one press at a time', () => {
    expect(dragStart(press(row), EVENT)).toBe(true);
    expect([...listening.keys()].sort()).toEqual(['keydown', 'pointercancel', 'pointermove', 'pointerup']);
    // A second press while the first is down is not another drag.
    expect(dragStart(press(row, row, { pointerId: 2 }), EVENT)).toBe(false);
    // Another pointer letting go does not end it; this one does.
    listening.get('pointercancel')!({ pointerId: 2 });
    expect(listening.size).toBe(4);
    listening.get('pointercancel')!({ pointerId: 1 });
    expect(listening.size).toBe(0);
    expect(dragStart(press(row), EVENT)).toBe(true);
  });

  it('leaves alone a press that is not the main button of the main pointer', () => {
    expect(dragStart(press(row, row, { button: 2 }), EVENT)).toBe(false);
    expect(dragStart(press(row, row, { isPrimary: false }), EVENT)).toBe(false);
    expect(listening.size).toBe(0);
  });

  it('leaves a finger to scroll, unless it is on the handle', () => {
    expect(dragStart(press(row, row, { pointerType: 'touch' }), EVENT)).toBe(false);
    const grip = new Node('span', {}, new Node('span', { 'data-drag-handle': '' }, row));
    expect(dragStart(press(grip, row, { pointerType: 'touch' }), EVENT)).toBe(true);
  });

  it('lets the controls inside a row work as controls, unless they are on the handle', () => {
    for (const control of [new Node('button', {}, row), new Node('span', {}, new Node('a', {}, row)), new Node('p', { contenteditable: 'true' }, row)]) {
      expect(dragStart(press(control, row), EVENT)).toBe(false);
    }
    const handle = new Node('button', { 'data-drag-handle': '' }, row);
    expect(dragStart(press(handle, row), EVENT)).toBe(true);
  });

  describe('on a pin carried off the map', () => {
    // A pin is a button inside the marker the map places, and the press is heard on the marker.
    const marker = new Node('div', { class: 'trip-map__mark' });
    const pin = new Node('button', { class: 'trip-map__pin' }, marker);
    const digits = new Node('span', {}, pin);
    const chip = () => asElement(new Node('div'));

    it('takes a mouse press on the pin, or on what is in it, when the pin is what is dragged', () => {
      expect(dragStart(press(pin, marker), PLACE, { source: asElement(pin), ghost: chip })).toBe(true);
      listening.get('pointercancel')!({ pointerId: 1 });
      expect(dragStart(press(digits, marker), PLACE, { source: asElement(pin), ghost: chip })).toBe(true);
    });

    it('would take the pin for a control inside the marker if it were not named as what is dragged', () => {
      expect(dragStart(press(pin, marker), PLACE)).toBe(false);
    });

    it('leaves a finger on a pin to move the map', () => {
      expect(dragStart(press(pin, marker, { pointerType: 'touch' }), PLACE, { source: asElement(pin), ghost: chip })).toBe(false);
      expect(listening.size).toBe(0);
    });
  });
});

describe('placeChip', () => {
  it("is the place's chip from the tray, with its name, or 'Place' when it has none", () => {
    vi.stubGlobal('document', { createElement: (tag: string) => ({ tagName: tag.toUpperCase(), className: '', textContent: '' }) });
    expect(placeChip('Sensō-ji')).toMatchObject({ tagName: 'DIV', className: 'tray-chip', textContent: 'Sensō-ji' });
    expect(placeChip('').textContent).toBe('Place');
  });
});
