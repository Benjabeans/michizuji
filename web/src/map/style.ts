// The trip map's own MapLibre style: a quiet "paper" map on OpenFreeMap's OpenMapTiles vector tiles.
// Greys only. Rail and stations are drawn stronger than roads. Labels prefer English/Latin names.
import type {
  DataDrivenPropertyValueSpecification,
  ExpressionSpecification,
  FilterSpecification,
  LayerSpecification,
  StyleSpecification,
} from 'maplibre-gl';
import type { MapTheme } from './types.ts';

/** OpenFreeMap's hosted planet tiles (OpenMapTiles schema, no key). TileJSON. */
export const TILES_URL = 'https://tiles.openfreemap.org/planet';
/** Glyph PBFs for the Noto Sans stacks below. CJK falls back to local fonts (localIdeographFontFamily). */
export const GLYPHS_URL = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';
/** Not used by this style (no icons), listed so the next person knows where it lives. */
export const SPRITE_URL = 'https://tiles.openfreemap.org/sprites/ofm_f384/ofm';

/** Shown by the attribution control. OpenFreeMap, OpenMapTiles and OpenStreetMap all ask for credit. */
export const ATTRIBUTION =
  '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> ' +
  '<a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">&copy; OpenMapTiles</a> ' +
  'Data from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">&copy; OpenStreetMap contributors</a>';

export const BASE_SOURCE_ID = 'openmaptiles';

/** Local CJK fallback, so Japanese names render without fetching CJK glyph ranges. */
export const LOCAL_IDEOGRAPH_FONTS =
  '"Hiragino Sans", "Hiragino Kaku Gothic ProN", "Noto Sans JP", "Noto Sans CJK JP", "Yu Gothic", "Meiryo", sans-serif';

const FONT_REGULAR = ['Noto Sans Regular'];
const FONT_BOLD = ['Noto Sans Bold'];
const FONT_ITALIC = ['Noto Sans Italic'];

export interface MapPalette {
  land: string;
  water: string;
  green: string;
  building: string;
  roadMinor: string;
  roadMajor: string;
  roadCasing: string;
  path: string;
  rail: string;
  /** Rail seen from far out. */
  railLow: string;
  /** Underground rail: quieter than the surface line, but clear on a white road. */
  railUnder: string;
  ferry: string;
  boundary: string;
  stationFill: string;
  label: string;
  label2: string;
  halo: string;
  route: string;
}

/** Light: the guide's paper tokens. Land is --canvas, roads are --card, ink is --ink. */
export const LIGHT_PALETTE: MapPalette = {
  land: '#ececec',
  water: '#d3d3d3',
  green: '#e4e4e4',
  building: '#e1e1e1',
  roadMinor: '#f9f9f9',
  roadMajor: '#ffffff',
  roadCasing: '#d6d6d6',
  path: '#c4c4c4',
  rail: '#191919',
  railLow: '#595959',
  railUnder: '#6e6e6e',
  ferry: '#a0a0a0',
  boundary: '#8a8a8a',
  stationFill: '#ffffff',
  label: '#191919',
  label2: '#595959',
  halo: '#ececec',
  route: '#191919',
};

/** Dark: the same structure on the dark tokens (--canvas #121212, --card #1c1c1c, ink #ededed). */
export const DARK_PALETTE: MapPalette = {
  land: '#151515',
  water: '#0a0a0a',
  green: '#191919',
  building: '#1d1d1d',
  roadMinor: '#222222',
  roadMajor: '#2c2c2c',
  roadCasing: '#0f0f0f',
  path: '#2e2e2e',
  rail: '#cfcfcf',
  railLow: '#8f8f8f',
  railUnder: '#848484',
  ferry: '#5c5c5c',
  boundary: '#5c5c5c',
  stationFill: '#151515',
  label: '#ededed',
  label2: '#a3a3a3',
  halo: '#121212',
  route: '#ededed',
};

export function paletteFor(theme: MapTheme): MapPalette {
  return theme === 'dark' ? DARK_PALETTE : LIGHT_PALETTE;
}

// ---------------------------------------------------------------------------------------------
// Expressions

/** English name, else the tile's Latin name, else the local name (often Japanese). */
export const NAME: ExpressionSpecification = ['coalesce', ['get', 'name:en'], ['get', 'name:latin'], ['get', 'name']];

const isLine: ExpressionSpecification = ['match', ['geometry-type'], ['LineString', 'MultiLineString'], true, false];
const isPolygon: ExpressionSpecification = ['match', ['geometry-type'], ['Polygon', 'MultiPolygon'], true, false];
const isPoint: ExpressionSpecification = ['match', ['geometry-type'], ['Point', 'MultiPoint'], true, false];
const notTunnel: ExpressionSpecification = ['!=', ['get', 'brunnel'], 'tunnel'];
const isTunnel: ExpressionSpecification = ['==', ['get', 'brunnel'], 'tunnel'];

/** Linear zoom ramp: zr(12, 1, 16, 4) */
function zr(...stops: (number | ExpressionSpecification)[]): ExpressionSpecification {
  return ['interpolate', ['linear'], ['zoom'], ...stops] as ExpressionSpecification;
}
/** Exponential zoom ramp for widths that should grow with the ground. */
function zx(base: number, ...stops: (number | ExpressionSpecification)[]): ExpressionSpecification {
  return ['interpolate', ['exponential', base], ['zoom'], ...stops] as ExpressionSpecification;
}

/**
 * Stations are named, and dotted, from this zoom in: the map tiles carry no stations further
 * out, whatever a layer's own minzoom says (measured: 57 names at zoom 12, none at 11.95).
 * Further out the map is about cities, not stations, and the trip's rides within a city are
 * drawn as plain lines (RouteLayer).
 */
export const STATION_NAMES_FROM = 12;

/**
 * Train stations always; subway stations and tram stops only from the given zooms. Big stations
 * come as several points (one per line or operator), so subway names wait for street zoom.
 */
function stationFilter(subwayFrom: number, tramFrom: number): FilterSpecification {
  return [
    'all',
    isPoint,
    ['==', ['get', 'class'], 'railway'],
    [
      'match',
      ['get', 'subclass'],
      ['station', 'halt'],
      true,
      ['subway'],
      ['>=', ['zoom'], subwayFrom],
      ['tram_stop'],
      ['>=', ['zoom'], tramFrom],
      false,
    ],
  ];
}

/**
 * Tunnels get their own dashed layer from zoom 12. Further out than that a main line is drawn
 * straight through them, so a line with many tunnels doesn't break into pieces.
 */
const SURFACE_OR_FAR: ExpressionSpecification = ['any', notTunnel, ['<', ['zoom'], 12]];

/** Yards, sidings and spurs only at street zoom. */
const RAIL_SERVICE: ExpressionSpecification = ['any', ['!', ['has', 'service']], ['>=', ['zoom'], 16]];

const STATION_SORT: DataDrivenPropertyValueSpecification<number> = [
  '+',
  ['match', ['get', 'subclass'], ['station'], 0, ['halt'], 50, ['subway'], 100, 200],
  ['coalesce', ['get', 'rank'], 50],
];

// ---------------------------------------------------------------------------------------------
// Layers

function baseLayers(p: MapPalette): LayerSpecification[] {
  const src = BASE_SOURCE_ID;
  return [
    { id: 'background', type: 'background', paint: { 'background-color': p.land } },
    {
      id: 'green',
      type: 'fill',
      source: src,
      'source-layer': 'landcover',
      minzoom: 8,
      filter: ['all', isPolygon, ['match', ['get', 'class'], ['wood', 'grass'], true, false]],
      paint: { 'fill-color': p.green, 'fill-opacity': zr(8, 0, 11, 1) },
    },
    {
      id: 'water',
      type: 'fill',
      source: src,
      'source-layer': 'water',
      filter: ['all', isPolygon, notTunnel],
      paint: { 'fill-color': p.water, 'fill-antialias': true },
    },
    {
      id: 'waterway',
      type: 'line',
      source: src,
      'source-layer': 'waterway',
      minzoom: 9,
      filter: [
        'all',
        isLine,
        notTunnel,
        ['match', ['get', 'class'], ['river', 'canal'], true, ['>=', ['zoom'], 13]],
      ],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': p.water,
        'line-width': zx(1.4, 9, ['match', ['get', 'class'], ['river'], 0.8, 0.4], 14, ['match', ['get', 'class'], ['river'], 2.5, 1], 18, ['match', ['get', 'class'], ['river'], 8, 3]),
      },
    },
    {
      id: 'building',
      type: 'fill',
      source: src,
      'source-layer': 'building',
      minzoom: 14.5,
      paint: { 'fill-color': p.building, 'fill-opacity': zr(14.5, 0, 16, 1) },
    },
    {
      id: 'aeroway',
      type: 'line',
      source: src,
      'source-layer': 'aeroway',
      minzoom: 11,
      filter: ['all', isLine, ['match', ['get', 'class'], ['runway', 'taxiway'], true, false]],
      paint: {
        'line-color': p.roadMajor,
        'line-width': zx(1.5, 11, ['match', ['get', 'class'], ['runway'], 1.5, 0.3], 14, ['match', ['get', 'class'], ['runway'], 10, 2], 17, ['match', ['get', 'class'], ['runway'], 60, 14]),
      },
    },
    {
      id: 'ferry',
      type: 'line',
      source: src,
      'source-layer': 'transportation',
      minzoom: 8,
      filter: ['all', isLine, ['==', ['get', 'class'], 'ferry']],
      paint: { 'line-color': p.ferry, 'line-width': 0.8, 'line-dasharray': [4, 3] },
    },
    {
      id: 'road-minor',
      type: 'line',
      source: src,
      'source-layer': 'transportation',
      minzoom: 12.5,
      filter: ['all', isLine, notTunnel, ['match', ['get', 'class'], ['minor', 'service'], true, false]],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': p.roadMinor,
        'line-opacity': zr(12.5, 0, 13.5, 1),
        'line-width': zx(1.5, 13, ['match', ['get', 'class'], ['service'], 0.3, 0.6], 15, ['match', ['get', 'class'], ['service'], 1.2, 2.5], 18, ['match', ['get', 'class'], ['service'], 5, 12]),
      },
    },
    {
      id: 'path',
      type: 'line',
      source: src,
      'source-layer': 'transportation',
      minzoom: 15.5,
      filter: ['all', isLine, notTunnel, ['==', ['get', 'class'], 'path']],
      paint: { 'line-color': p.path, 'line-width': zr(15.5, 0.6, 18, 1.2), 'line-dasharray': [2, 2] },
    },
    {
      id: 'road-major-casing',
      type: 'line',
      source: src,
      'source-layer': 'transportation',
      minzoom: 11,
      filter: ['all', isLine, notTunnel, ['match', ['get', 'class'], ['motorway', 'trunk', 'primary'], true, false]],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': p.roadCasing,
        'line-opacity': zr(11, 0, 12, 1),
        'line-width': zx(1.5, 11, ['match', ['get', 'class'], ['motorway', 'trunk'], 2.4, 2], 14, ['match', ['get', 'class'], ['motorway', 'trunk'], 6.5, 5.5], 18, ['match', ['get', 'class'], ['motorway', 'trunk'], 30, 26]),
      },
    },
    {
      id: 'road-major',
      type: 'line',
      source: src,
      'source-layer': 'transportation',
      minzoom: 6,
      filter: [
        'all',
        isLine,
        notTunnel,
        ['match', ['get', 'class'], ['motorway', 'trunk', 'primary', 'secondary', 'tertiary'], true, false],
      ],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': p.roadMajor,
        'line-width': zx(
          1.5,
          6,
          ['match', ['get', 'class'], ['motorway', 'trunk'], 0.5, 0],
          10,
          ['match', ['get', 'class'], ['motorway', 'trunk'], 1, ['primary'], 0.8, 0.3],
          14,
          ['match', ['get', 'class'], ['motorway', 'trunk'], 5, ['primary'], 4, 3],
          18,
          ['match', ['get', 'class'], ['motorway', 'trunk'], 28, ['primary'], 24, 18],
        ),
      },
    },
    // Rail is one family of marks in the rail's own colour, so a line reads as a railway
    // wherever it goes: ink with cross ties on the surface, grey dashes underground.
    // The dashes are dark enough to show on the white roads that subways run beneath; drawn
    // pale, they vanished there and the stations looked strung along a white road.
    {
      id: 'rail-tunnel',
      type: 'line',
      source: src,
      'source-layer': 'transportation',
      minzoom: 12,
      filter: ['all', isLine, isTunnel, ['match', ['get', 'class'], ['rail', 'transit'], true, false], ['!', ['has', 'service']]],
      paint: { 'line-color': p.railUnder, 'line-width': zr(12, 0.9, 15, 1.2, 18, 1.8), 'line-dasharray': [3, 2] },
    },
    {
      id: 'transit',
      type: 'line',
      source: src,
      'source-layer': 'transportation',
      minzoom: 12,
      filter: ['all', isLine, notTunnel, ['match', ['get', 'class'], ['transit', 'aerialway'], true, false], ['!', ['has', 'service']]],
      paint: {
        'line-color': p.rail,
        'line-width': zr(12, 0.6, 15, 1.2, 18, 2),
        'line-dasharray': ['match', ['get', 'class'], ['aerialway'], ['literal', [1, 2]], ['literal', [1, 0]]],
      },
    },
    {
      id: 'rail',
      type: 'line',
      source: src,
      'source-layer': 'transportation',
      minzoom: 6,
      filter: ['all', isLine, SURFACE_OR_FAR, ['==', ['get', 'class'], 'rail'], RAIL_SERVICE],
      layout: { 'line-join': 'round' },
      paint: {
        'line-color': ['step', ['zoom'], p.railLow, 11, p.rail],
        'line-width': zr(6, 0.6, 10, 0.9, 12, 1.2, 15, 1.5, 18, 2.2),
      },
    },
    // Cross ties: short ink ticks across the line, the drafting symbol for a railway.
    {
      id: 'rail-ticks',
      type: 'line',
      source: src,
      'source-layer': 'transportation',
      minzoom: 13,
      filter: ['all', isLine, notTunnel, ['==', ['get', 'class'], 'rail'], RAIL_SERVICE],
      paint: {
        'line-color': p.rail,
        'line-width': zr(13, 5, 16, 7, 18, 9),
        'line-dasharray': [0.2, 3.5],
        'line-opacity': zr(13, 0, 13.5, 1),
      },
    },
    // Metro, light rail, monorail and tram lines above ground get the same cross ties, a size
    // smaller, so every railway reads as one and the main lines still lead.
    {
      id: 'transit-ticks',
      type: 'line',
      source: src,
      'source-layer': 'transportation',
      minzoom: 13,
      filter: ['all', isLine, notTunnel, ['==', ['get', 'class'], 'transit'], ['!', ['has', 'service']]],
      paint: {
        'line-color': p.rail,
        'line-width': zr(13, 3.5, 16, 5, 18, 6.5),
        'line-dasharray': [0.25, 4],
        'line-opacity': zr(13, 0, 13.5, 1),
      },
    },
    {
      id: 'boundary',
      type: 'line',
      source: src,
      'source-layer': 'boundary',
      minzoom: 4,
      maxzoom: 14,
      filter: [
        'all',
        ['match', ['get', 'admin_level'], [2, 4], true, false],
        ['!=', ['get', 'maritime'], 1],
      ],
      paint: {
        'line-color': p.boundary,
        'line-width': ['match', ['get', 'admin_level'], [2], 1, 0.75],
        'line-dasharray': [4, 3],
        'line-opacity': zr(4, 0.6, 8, 0.9),
      },
    },
  ];
}

function labelLayers(p: MapPalette): LayerSpecification[] {
  const src = BASE_SOURCE_ID;
  const halo = { 'text-halo-color': p.halo, 'text-halo-width': 1.5, 'text-halo-blur': 0 };
  return [
    {
      id: 'water-label',
      type: 'symbol',
      source: src,
      'source-layer': 'water_name',
      filter: ['all', isPoint, ['any', ['!=', ['get', 'class'], 'lake'], ['>=', ['zoom'], 15.5]]],
      layout: {
        'text-field': NAME,
        'text-font': FONT_ITALIC,
        'text-size': zr(4, 10, 10, 12.5),
        'text-max-width': 7,
        'text-letter-spacing': 0.04,
      },
      paint: { 'text-color': p.label2, ...halo },
    },
    {
      id: 'waterway-label',
      type: 'symbol',
      source: src,
      'source-layer': 'waterway',
      minzoom: 13,
      filter: ['all', isLine, ['==', ['get', 'class'], 'river']],
      layout: {
        'symbol-placement': 'line',
        'text-field': NAME,
        'text-font': FONT_ITALIC,
        'text-size': 11,
        'text-letter-spacing': 0.04,
        'symbol-spacing': 400,
      },
      paint: { 'text-color': p.label2, ...halo },
    },
    {
      id: 'road-label',
      type: 'symbol',
      source: src,
      'source-layer': 'transportation_name',
      minzoom: 14.5,
      filter: [
        'all',
        isLine,
        [
          'match',
          ['get', 'class'],
          ['motorway', 'trunk', 'primary', 'secondary', 'tertiary'],
          true,
          ['minor'],
          ['>=', ['zoom'], 16],
          false,
        ],
      ],
      layout: {
        'symbol-placement': 'line',
        'text-field': NAME,
        'text-font': FONT_REGULAR,
        'text-size': zr(14.5, 10, 17, 11.5),
        'symbol-spacing': 350,
        'text-max-angle': 30,
      },
      paint: { 'text-color': p.label2, ...halo },
    },
    {
      id: 'peak-label',
      type: 'symbol',
      source: src,
      'source-layer': 'mountain_peak',
      minzoom: 11,
      filter: ['all', isPoint, ['has', 'name']],
      layout: {
        'text-field': NAME,
        'text-font': FONT_ITALIC,
        'text-size': 10.5,
        'text-max-width': 8,
        'symbol-sort-key': ['coalesce', ['get', 'rank'], 99],
      },
      paint: { 'text-color': p.label2, ...halo },
    },
    {
      id: 'airport-label',
      type: 'symbol',
      source: src,
      'source-layer': 'aerodrome_label',
      minzoom: 9,
      filter: ['all', isPoint, ['has', 'iata']],
      layout: {
        'text-field': NAME,
        'text-font': FONT_REGULAR,
        'text-size': zr(9, 10.5, 14, 12),
        'text-max-width': 8,
      },
      paint: { 'text-color': p.label2, ...halo },
    },
    {
      id: 'station-dot',
      type: 'circle',
      source: src,
      'source-layer': 'poi',
      minzoom: 11,
      filter: stationFilter(15, 15),
      paint: {
        'circle-color': p.stationFill,
        'circle-stroke-color': ['match', ['get', 'subclass'], ['station', 'halt'], p.rail, p.label2],
        'circle-radius': zr(
          11,
          2,
          14,
          ['match', ['get', 'subclass'], ['station', 'halt'], 3, 2],
          17,
          ['match', ['get', 'subclass'], ['station', 'halt'], 4.5, 3.5],
        ),
        'circle-stroke-width': zr(11, 1, 14, 1.5),
        'circle-pitch-alignment': 'map',
      },
    },
    {
      id: 'station-label',
      type: 'symbol',
      source: src,
      'source-layer': 'poi',
      minzoom: STATION_NAMES_FROM,
      filter: stationFilter(16, 16),
      layout: {
        'text-field': NAME,
        'text-font': ['match', ['get', 'subclass'], ['station', 'halt'], ['literal', FONT_BOLD], ['literal', FONT_REGULAR]],
        'text-size': zr(11.5, 10.5, 14, 11.5, 17, 13),
        'text-max-width': 8,
        'text-variable-anchor': ['left', 'right'],
        'text-radial-offset': 0.75,
        'text-justify': 'auto',
        'text-padding': 4,
        'symbol-sort-key': STATION_SORT,
      },
      paint: {
        'text-color': ['match', ['get', 'subclass'], ['station', 'halt'], p.label, p.label2],
        ...halo,
      },
    },
    {
      id: 'place-neighbourhood',
      type: 'symbol',
      source: src,
      'source-layer': 'place',
      minzoom: 15.5,
      filter: ['match', ['get', 'class'], ['neighbourhood', 'hamlet', 'isolated_dwelling'], true, false],
      layout: {
        'text-field': NAME,
        'text-font': FONT_REGULAR,
        'text-size': 10.5,
        'text-max-width': 7,
        'symbol-sort-key': ['coalesce', ['get', 'rank'], 99],
      },
      paint: { 'text-color': p.label2, ...halo },
    },
    {
      id: 'place-quarter',
      type: 'symbol',
      source: src,
      'source-layer': 'place',
      minzoom: 11,
      maxzoom: 16.5,
      filter: ['match', ['get', 'class'], ['suburb', 'quarter'], true, false],
      layout: {
        'text-field': NAME,
        'text-font': FONT_REGULAR,
        'text-size': zr(11, 9.5, 15, 10.5),
        'text-transform': 'uppercase',
        'text-letter-spacing': 0.08,
        'text-max-width': 8,
        'symbol-sort-key': ['coalesce', ['get', 'rank'], 99],
      },
      paint: { 'text-color': p.label2, ...halo },
    },
    {
      id: 'place-town',
      type: 'symbol',
      source: src,
      'source-layer': 'place',
      minzoom: 8,
      filter: ['match', ['get', 'class'], ['town', 'village'], true, false],
      layout: {
        'text-field': NAME,
        'text-font': FONT_REGULAR,
        'text-size': zr(8, 10.5, 12, 12, 15, 13),
        'text-max-width': 8,
        'symbol-sort-key': ['coalesce', ['get', 'rank'], 99],
      },
      paint: { 'text-color': p.label, ...halo },
    },
    {
      id: 'place-island',
      type: 'symbol',
      source: src,
      'source-layer': 'place',
      minzoom: 13,
      filter: ['==', ['get', 'class'], 'island'],
      layout: { 'text-field': NAME, 'text-font': FONT_ITALIC, 'text-size': 11, 'text-max-width': 8 },
      paint: { 'text-color': p.label2, ...halo },
    },
    {
      id: 'place-city',
      type: 'symbol',
      source: src,
      'source-layer': 'place',
      minzoom: 4,
      filter: ['==', ['get', 'class'], 'city'],
      layout: {
        'text-field': NAME,
        'text-font': FONT_BOLD,
        'text-size': zr(4, 11, 8, 13, 11, 14.5, 14, 15),
        'text-max-width': 8,
        'symbol-sort-key': ['coalesce', ['get', 'rank'], 99],
      },
      paint: { 'text-color': p.label, ...halo },
    },
    {
      id: 'place-state',
      type: 'symbol',
      source: src,
      'source-layer': 'place',
      minzoom: 5,
      maxzoom: 9,
      filter: ['match', ['get', 'class'], ['state', 'province'], true, false],
      layout: {
        'text-field': NAME,
        'text-font': FONT_REGULAR,
        'text-size': 10,
        'text-transform': 'uppercase',
        'text-letter-spacing': 0.12,
        'text-max-width': 8,
      },
      paint: { 'text-color': p.label2, ...halo },
    },
    {
      id: 'place-country',
      type: 'symbol',
      source: src,
      'source-layer': 'place',
      maxzoom: 7,
      filter: ['==', ['get', 'class'], 'country'],
      layout: {
        'text-field': NAME,
        'text-font': FONT_BOLD,
        'text-size': zr(2, 10, 6, 13),
        'text-transform': 'uppercase',
        'text-letter-spacing': 0.12,
        'text-max-width': 8,
      },
      paint: { 'text-color': p.label2, ...halo },
    },
  ];
}

/**
 * The full style for a theme: the base map and its labels. The trip's own lines are not part of
 * it; RouteLayer draws them over the map, in the theme's colours (`route`, `label2`, `land`).
 */
export function buildMapStyle(theme: MapTheme): StyleSpecification {
  const p = paletteFor(theme);
  return {
    version: 8,
    name: `Trip paper (${theme})`,
    glyphs: GLYPHS_URL,
    // No colour transitions when the theme swaps: the HTML around the map changes at once too.
    transition: { duration: 0, delay: 0 },
    sources: {
      [BASE_SOURCE_ID]: { type: 'vector', url: TILES_URL, attribution: ATTRIBUTION },
    },
    layers: [...baseLayers(p), ...labelLayers(p)],
  };
}
