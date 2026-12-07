/**
 * The 10 categorical paints, in their assignment order. In markup, `data-color={paint}` sets
 * `--paint` (and the derived `--paint-wash` and `--paint-line`) for the current theme. Hex values
 * are here for surfaces that can't read CSS variables, such as map layers.
 */
export const PAINTS = ['blue', 'green', 'magenta', 'ochre', 'teal', 'rust', 'violet', 'olive', 'cerulean', 'rose'] as const;

export type Paint = (typeof PAINTS)[number];

/** Light and dark steps of each paint (equal OKLCH lightness within a mode). Dark steps also apply on strips. */
export const PAINT_HEX: Record<Paint, { light: string; dark: string }> = {
  blue: { light: '#3c73c5', dark: '#588cda' },
  green: { light: '#428731', dark: '#5e9f50' },
  magenta: { light: '#a55095', dark: '#bc6cab' },
  ochre: { light: '#9f6700', dark: '#bc7d19' },
  teal: { light: '#058f80', dark: '#05a291' },
  rust: { light: '#b65329', dark: '#cd6f49' },
  violet: { light: '#7c60bd', dark: '#927ad2' },
  olive: { light: '#7c7903', dark: '#94911b' },
  cerulean: { light: '#07819f', dark: '#029bbf' },
  rose: { light: '#b64b65', dark: '#cd677d' },
};

/** Names as people read them, for pickers. */
export const PAINT_LABEL: Record<Paint, string> = {
  blue: 'Blue',
  green: 'Green',
  magenta: 'Magenta',
  ochre: 'Ochre',
  teal: 'Teal',
  rust: 'Rust',
  violet: 'Violet',
  olive: 'Olive',
  cerulean: 'Cerulean',
  rose: 'Rose',
};

export function isPaint(v: unknown): v is Paint {
  return typeof v === 'string' && (PAINTS as readonly string[]).includes(v);
}
