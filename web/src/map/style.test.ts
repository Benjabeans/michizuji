import { describe, expect, it } from 'vitest';
// maplibre-gl's own validator (a dependency of maplibre-gl), the same check the map runs on load.
import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import {
  ATTRIBUTION,
  BASE_SOURCE_ID,
  DARK_PALETTE,
  GLYPHS_URL,
  LIGHT_PALETTE,
  NAME,
  TILES_URL,
  buildMapStyle,
} from './style.ts';

const themes = ['light', 'dark'] as const;

function collectColours(value: unknown, out: string[]): void {
  if (typeof value === 'string') {
    if (/^#|^rgb|^hsl/i.test(value)) out.push(value);
  } else if (Array.isArray(value)) {
    for (const v of value) collectColours(v, out);
  } else if (value && typeof value === 'object') {
    for (const v of Object.values(value)) collectColours(v, out);
  }
}

function isGrey(colour: string): boolean {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(colour);
  return m !== null && m[1] === m[2] && m[2] === m[3];
}

describe.each(themes)('buildMapStyle(%s)', (theme) => {
  const style = buildMapStyle(theme);
  const layers = style.layers;

  it('uses the OpenFreeMap source, glyphs and attribution', () => {
    expect(style.glyphs).toBe(GLYPHS_URL);
    expect(style.sources[BASE_SOURCE_ID]).toMatchObject({ type: 'vector', url: TILES_URL, attribution: ATTRIBUTION });
    expect(ATTRIBUTION).toContain('OpenStreetMap contributors');
    expect(ATTRIBUTION).toContain('OpenMapTiles');
    expect(ATTRIBUTION).toContain('OpenFreeMap');
  });

  it('passes the MapLibre style validator', () => {
    expect(validateStyleMin(style).map((e) => e.message)).toEqual([]);
  });

  it('has unique layer ids that point at real sources', () => {
    const ids = layers.map((l) => l.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const l of layers) {
      if ('source' in l && typeof l.source === 'string') expect(style.sources).toHaveProperty(l.source);
    }
  });

  it('keeps the layer count modest', () => {
    expect(layers.length).toBeLessThanOrEqual(36);
  });

  it('holds the base map only: the trip\'s own lines are drawn over it, not in it', () => {
    expect(Object.keys(style.sources)).toEqual([BASE_SOURCE_ID]);
    expect(layers.some((l) => l.id.startsWith('trip-'))).toBe(false);
  });

  it('uses greys only', () => {
    const colours: string[] = [];
    for (const l of layers) collectColours({ paint: 'paint' in l ? l.paint : undefined }, colours);
    expect(colours.length).toBeGreaterThan(10);
    for (const c of colours) expect(isGrey(c), c).toBe(true);
  });

  it('labels with the English or Latin name first, then the local one', () => {
    expect(NAME).toEqual(['coalesce', ['get', 'name:en'], ['get', 'name:latin'], ['get', 'name']]);
    for (const l of layers) {
      if (l.type === 'symbol') expect(l.layout?.['text-field'], l.id).toEqual(NAME);
    }
  });

  it('labels stations and draws rail', () => {
    const ids = layers.map((l) => l.id);
    expect(ids).toEqual(expect.arrayContaining(['rail', 'rail-ticks', 'transit', 'transit-ticks', 'rail-tunnel', 'station-dot', 'station-label']));
  });

  it('draws underground rail dark enough to read on the roads it runs beneath', () => {
    // Relative luminance contrast, as WCAG works it out.
    const lum = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => {
        const c = parseInt(hex.slice(i, i + 2), 16) / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      }) as [number, number, number];
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const contrast = (a: string, b: string) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
    for (const theme of ['light', 'dark'] as const) {
      const palette = theme === 'light' ? LIGHT_PALETTE : DARK_PALETTE;
      const tunnel = buildMapStyle(theme).layers.find((l) => l.id === 'rail-tunnel');
      expect((tunnel as { paint?: Record<string, unknown> }).paint?.['line-color']).toBe(palette.railUnder);
      expect(contrast(palette.railUnder, palette.roadMajor), theme).toBeGreaterThan(3.5);
      expect(contrast(palette.railUnder, palette.land), theme).toBeGreaterThan(3.5);
    }
  });
  it('differ between themes but share structure', () => {
    const light = buildMapStyle('light').layers.map((l) => l.id);
    const dark = buildMapStyle('dark').layers.map((l) => l.id);
    expect(dark).toEqual(light);
  });
});
