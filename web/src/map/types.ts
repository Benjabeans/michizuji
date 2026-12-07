/** How a pin is drawn. Matches the block states in the day list. */
export type PinState = 'placed' | 'backup' | 'candidate';

export type MapTheme = 'light' | 'dark';

export interface MapStop {
  id: string;
  lat: number;
  lng: number;
  title: string;
  /** CSS colour for the pin's paint strip (a var() reference or a hex). */
  paint: string;
  /** Number shown on the pin, in day order. Null for candidates. */
  n: number | null;
  state: PinState;
  /** Short second line for the tooltip, e.g. "Stop 9, at 15:30". */
  detail?: string;
  /** The pin's accessible name, when "Stop N: title" would misstate what the number is. */
  label?: string;
}

/**
 * A line on the map. 'link' is the plain line from one stop to the next; 'ride' and 'walk' are
 * the legs of the route kept or found for a stretch, drawn where they really go.
 */
export interface MapLine {
  kind: 'link' | 'ride' | 'walk';
  /** [lng, lat] pairs, in the order travelled. */
  coords: [number, number][];
  /** A ride's own line colour ('#rrggbb'), when its timetable gives one. */
  color?: string | null;
  /** The stretch of the day this line is part of. The lines of one stretch are pointed at and pressed as one. */
  stretch?: string;
  /**
   * How strongly it is drawn. 'solid' (the default): a route that was kept or typed, or the one
   * open in the transport menu. 'faint': a route that is only suggested. 'preview': the route
   * under the pointer in the transport menu, shown beside the open one.
   */
  strength?: 'solid' | 'faint' | 'preview';
  /** Steps back, while another stretch is being chosen. */
  back?: boolean;
  /** The stretch being chosen: drawn over the rest, with its stations named. */
  front?: boolean;
  /** A ride's stations, where it is boarded and where it is left. */
  from?: string;
  to?: string;
  /**
   * A ride within a city (a subway, a tram, a city bus, a local train), as against one between
   * cities. Zoomed out past where the map names stations, a local ride is a plain line: its
   * arrowheads would be a few crowded marks, and the direction that matters there is the
   * long ride's.
   */
  local?: boolean;
}

export interface MapPadding {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** [lng, lat] */
export type LngLatPair = [number, number];

/** [[west, south], [east, north]] */
export type BoundsPair = [LngLatPair, LngLatPair];

export interface TripMapProps {
  stops: MapStop[];
  /** The day's line: straight from stop to stop, and along the legs of the route kept or found for each stretch. */
  lines: MapLine[];
  /** A stretch pointed at somewhere else (its block in the plan): a faint route is drawn stronger. */
  lifted?: string | null;
  /** Called when the pointer comes onto a stretch's lines, and with null when it leaves them. */
  onRouteHover?: (stretch: string | null) => void;
  /** Called when a stretch's lines are pressed. Without it, lines are not pressable. */
  onRoutePress?: (stretch: string) => void;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  /** When this value changes, the map fits all stops. Changing stops alone does not move the map. */
  fitKey: string;
  /** Where to look when there are no stops: [[west, south], [east, north]]. */
  fallbackBounds?: [[number, number], [number, number]];
  /** Somewhere to look at: when `key` changes to a new value, the map moves to frame `bounds`. */
  focus?: { key: string; bounds: [[number, number], [number, number]] } | null;
  /** Extra padding in px to keep pins clear of things floating over the map. */
  padding?: Partial<{ top: number; right: number; bottom: number; left: number }>;
  /** Leave out the selected pin's tooltip: something beside the map (its menu) already says what it is. */
  noTip?: boolean;
  theme: MapTheme;
  /** Called when the bare map is clicked (not a pin). For dropping a pin later. */
  onMapClick?: (lngLat: { lng: number; lat: number }) => void;
  className?: string;
}
