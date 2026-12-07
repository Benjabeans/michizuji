/**
 * Where a menu sits (docs/plan.md §4, "Where a menu sits"). Opening one moves nothing: the plan
 * keeps its width and the map its size. The sizes here go with shell/seat.css.
 */
export type Layout = 'plan' | 'split' | 'map';

/**
 * `card`: floating on the map's left. `column`: the column the Plan layout keeps for it, which
 * shows the day while nothing is open. `over`: covering the screen's right edge, where neither
 * fits (a phone, a narrow window).
 */
export type Seat = 'card' | 'column' | 'over';

/** The floating card's width, and its gap from the map's edges. */
export const CARD_WIDTH = 380;
export const CARD_GAP = 12;
/** The column a menu has in the Plan layout. */
export const COLUMN_WIDTH = 400;
/** Below this the Plan layout has no room to spare for the column. */
export const COLUMN_MIN_WIDTH = 900;

/**
 * The seat for a layout in a window `width` wide, with `share` of it given to the plan in
 * Split. A width of 0 is a window not measured yet, taken to be roomy.
 */
export function seatFor(layout: Layout, width: number, share: number): Seat {
  if (width === 0) return layout === 'plan' ? 'column' : 'card';
  if (layout === 'plan') return width >= COLUMN_MIN_WIDTH ? 'column' : 'over';
  const mapWidth = layout === 'map' ? width : width * (1 - share);
  return mapWidth >= CARD_WIDTH + 2 * CARD_GAP ? 'card' : 'over';
}
