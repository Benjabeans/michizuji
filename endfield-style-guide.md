# Endfield-style UI guide: "facility terminal"

A portable summary of the look built for TSS Planner (the full spec is
`~/Dev/tss_planner/docs/design-system.md`, the live CSS is `web/src/styles.css`, and the
style tile is `docs/design/style-tile.html`).

**The idea:** the app looks like internal software at a heavy-industry company. It is built
from light grey paper panels, near-black title strips, one flat safety yellow, an
equipment-manual voice, and `current /max` readouts.

**Inspired by, never copied.** Never use the game's name, logos, wordmarks, triangle marks,
character art, icons, fonts (Gilroy, Novecento, HarmonyOS Sans), screen layouts, textures or
its magenta/mint/yellow tri-colour tick. The word "Endfield" never appears in a product.

---

## 1. Seven rules

1. **Light paper, dark strips.** Most of the screen is light grey and white. Near-black is
   used for title strips, menus, tooltips and toasts. Never use cyan, glow, gradients or blur.
2. **One yellow, as a fill.** `--signal` marks the single most important thing: the
   selection, the primary action, or an urgent warning. It always carries ink text and an ink
   edge, and is never used as text or thin lines on light surfaces. It covers under 5% of
   any screen.
3. **Numbers are the heroes.** Write quantities as `12 /20`: a big value, a small light
   `/max`, and a tiny caps label above it when the context needs naming.
4. **Set square, press round.** Anything that holds a value or a place is square (radius 0).
   Anything you press to make something happen is round: capsules (999px) and circular icon
   buttons (50%). There is nothing in between.
5. **Manual voice.** Titles on strips read `// Title`. Section headings read `▌Heading`.
   Details are attribute rows: the label on the left, the value on the right, with dashed
   rules between rows.
6. **Annotate with real data only.** IDs, codes, timestamps and barcodes made from real IDs
   may sit at panel edges in small mono type. Never invent serials, UIDs or "SYSTEM ONLINE".
7. **Spend boldness in one place.** Choose one signature surface (in the planner, the
   calendar as a placement grid) and give its states physical treatments: hatching, dashed
   ghosts and ✕ corner marks.

### Never → instead

| Cliché | Instead |
|---|---|
| Rounded white cards, soft shadows | Square panels, 1px rules, dark strips for hierarchy |
| Pastel blocks | White block, 4px paint strip on the left, light tint |
| `A · B · C` meta strings | Aligned columns, or a 1×10px vertical rule |
| An all-caps eyebrow on every heading | Caps only in readout labels and stamps |
| Gradients, glow, glass, neon | Flat fills, hatching, hairlines |
| Monospace as decoration | Mono only for literal IDs and timestamps |
| Fade-and-slide everywhere | One wipe for panels, colour transitions on hover, nothing ambient |

---

## 2. Tokens (drop-in CSS)

```css
:root {
  color-scheme: light;
  --canvas: #ececec;      /* app background behind panels */
  --card: #ffffff;        /* panels, rows */
  --sunken: #f5f5f5;      /* group headers, drawers, baselines */
  --strip: #191919;       /* header, panel title bars, menus, tooltips, toasts */
  --strip-2: #2a2a2a;     /* chips and hover rows on strips */
  --strip-edge: #2e2e2e;
  --ink: #191919;         /* text, strong borders (17.6:1) */
  --text-2: #595959;      /* secondary text, /max (7.0:1) */
  --on-strip: #ffffff;
  --on-strip-2: #a6a6a6;
  --rule: #dadada;        /* decorative hairlines */
  --rule-strong: #8a8a8a; /* borders that mean something (3.45:1) */
  --signal: #ffe600;      /* THE yellow, a fill only on light */
  --signal-ink: #191919;  /* text on yellow, both modes */
  --danger: #c8232f;
  --danger-fill: #c8232f; /* solid red blocks with white text */
  --danger-wash: color-mix(in oklab, #c8232f 10%, #fff);
  --ok: #2e7031;
  --warn: #8a5300;
  --notice: #ff7500;      /* 8px diamond badge only, no text */
  --accent-magenta: #ff00f0; /* "now" dot in time series, ≤8px, never text */
  --accent-mint: #00ffa2;    /* live-feed lamp only, with an ink edge on paper */
  --float-shadow: 0 6px 18px rgb(0 0 0 / .22); /* floating layers only */
  --focus-outline: var(--ink);
  --focus-halo: var(--signal);
  --tex-ink: rgb(0 0 0 / .055); /* detail-layer textures */
}
/* Dark: repeat this block under @media (prefers-color-scheme: dark) { :root:not([data-theme='light']) {…} } */
:root[data-theme='dark'] {
  color-scheme: dark;
  --canvas: #121212; --card: #1c1c1c; --sunken: #171717;
  --strip: #050505; --strip-2: #202020;
  --ink: #ededed; --text-2: #a3a3a3; --on-strip: #ededed; --on-strip-2: #8f8f8f;
  --rule: #2c2c2c; --rule-strong: #737373;
  --danger: #ff6b6b; --danger-wash: color-mix(in oklab, #ff6b6b 14%, #1c1c1c);
  --ok: #6cc070; --warn: #f0a63a;
  --focus-outline: var(--signal); --focus-halo: transparent;
  --tex-ink: rgb(255 255 255 / .05);
}
/* Scopes: components work unchanged inside a strip or on a yellow fill. */
.on-strip {
  --ink: var(--on-strip); --text-2: var(--on-strip-2); --card: var(--strip);
  --sunken: var(--strip-2); --rule: var(--strip-edge); --rule-strong: #6b6b6b;
  --danger: #ff6b6b; --warn: #f0a63a; --ok: #6cc070;
  --focus-outline: var(--signal); --focus-halo: transparent;
  background: var(--strip); color: var(--on-strip);
}
.on-signal {
  --ink: var(--signal-ink); --text-2: #3d3d3d; --card: var(--signal);
  --rule: rgb(25 25 25 / .3); --rule-strong: var(--signal-ink);
  background: var(--signal); color: var(--signal-ink);
}
```

- Yellow on white has no visible edge (1.27:1), so every yellow fill gets a 1px ink border
  or sits beside a dark strip.
- Yellow may be text or icons only on dark surfaces (13.5:1).
- White on dark-mode `--danger` fails (2.8:1), so use `--danger-fill` under white text.

**Categorical paints** (equal OKLCH lightness, colour-blind checked; keep yellow and red out
for selection and errors). Order, light / dark:
blue `#3c73c5`/`#588cda` · green `#428731`/`#5e9f50` · magenta `#a55095`/`#bc6cab` ·
ochre `#9f6700`/`#bc7d19` · teal `#058f80`/`#05a291` · rust `#b65329`/`#cd6f49` ·
violet `#7c60bd`/`#927ad2` · olive `#7c7903`/`#94911b` · cerulean `#07819f`/`#029bbf` ·
rose `#b64b65`/`#cd677d`.
Derive tints, never hand-pick them: wash = `color-mix(in oklab, var(--paint) 9%, var(--card))`
(16% in dark), line = 45%. Text on a painted block stays `--ink`.

---

## 3. Type

| Role | Family |
|---|---|
| Display: readouts, codes, titles, day names | **Space Grotesk** 500–700, −0.01em at ≥15px |
| UI and body | **IBM Plex Sans** 400/500/600, `tabular-nums` for times and counts |
| Literal IDs, timestamps, serials | **IBM Plex Mono** 400/500 |

| Name | px / line-height | Use |
|---|---|---|
| micro | 10.5 / 1.2, 600, CAPS, +0.06em | readout labels, column heads, stamps only |
| meta | 11.5 / 1.35 | secondary lines |
| body | 13 / 1.45 | default |
| body-l | 14 / 1.45 | panel body |
| code | 15 / 1.2, Grotesk 600 | item codes in lists |
| title | 18 / 1.25, Grotesk 600 | section titles, option numbers |
| display | 24 / 1.1, Grotesk 600 | panel title |
| readout | 20–28 / 1, Grotesk 500 | big numbers |

Use sentence case everywhere except micro labels and stamps.

---

## 4. Shape, lines, space, depth, motion

- **Radius:** 0 for panels, cards, blocks, tags, menus, fields, selects, checkboxes, switches,
  chips, tabs and segments. 999px for capsules. 50% for icon buttons, radios and the circle
  inside a capsule. No other values.
- **Lines:**
  - 1px `--rule` for hairlines and 1px `--rule-strong` for borders that mean something.
  - 1.5px `--ink` for selection and ghost outlines.
  - Dashes are 4 on, 3 off.
- **Hatch:** `repeating-linear-gradient(135deg, var(--hatch) 0 1.5px, transparent 1.5px 6px)`.
- **Space:** a 4px base, with steps of 4, 8, 12, 16, 24 and 32. Panel padding is 12px dense
  or 16px default. A section heading has 16px above it and 8px below.
- **Heights:**
  - Desktop: controls 32px, search 36px, icon buttons 30px (26px small), tags 18px, menu
    items 32px.
  - Phones: everything is 44px.
- **Depth:** in-page panels have no shadows. Only floating layers (menus, tooltips, toasts,
  mobile sheets) get `--float-shadow`, on a `--strip` panel.
- **Motion:**
  - Colour and background changes take 160ms ease-out.
  - Panels open with a left-to-right wipe:
    `clip-path: inset(0 100% 0 0) → inset(0)`, with opacity .6 → 1, 220ms ease-out.
  - Menus fade in over 120ms.
  - **Exits mirror entrances**, a little faster and easing in (wipe back 180ms, fade 120ms),
    by every route that closes the surface.
  - Nothing ambient and no bounce. Under `prefers-reduced-motion`, all durations are 0.
- **Focus (everything):**
  `outline: 2px solid var(--focus-outline); outline-offset: 2px; box-shadow: 0 0 0 4px var(--focus-halo);`
  This gives an ink ring with a yellow halo, or a yellow ring alone on dark.
- **Icons:** Lucide at stroke 2.
  - Sizes: 12px in chips and tags, 14px in menus and beside body text, 16px in icon buttons,
    20px in mobile tabs.
  - ✓ marks at 12px or under use stroke 3.

---

## 5. Components

- **Header strip** (48px, `--strip`):
  - A mark of three 4×16px bars (white, yellow, one paint) with 2px gaps, followed by the
    app name in Grotesk 600 15px.
  - Picker chips in `--strip-2`, square, 28px.
  - Readouts sit on the right.
  - A problem count turns its whole readout into a `--danger-fill` block with a ✕.
- **Readout:** a micro label on top, the value in Grotesk 500, then a thin space and `/max`
  at 55% size in `--text-2`. Sizes are S (16px), M (20px) and L (28px). An optional 3px
  meter sits underneath: yellow fill on a `#3a3a3a` track, red when over the cap.
- **Capsules:**
  - Primary: yellow fill, 1px ink border, ink 13px 600 label, and a trailing 20px ink circle
    holding a white icon (✓, +, →). At most one per view.
  - Secondary: card fill, ink border, an outlined circle.
  - Destructive: a secondary with a `--danger` label and a ✕ circle.
  - Labels say what happens. Never append "→"; the circle carries the direction.
- **Icon button:** a 30px circle with a 1px `--rule-strong` border, ink on hover. It fills
  with ink and shows a white icon while held, toggled (`aria-pressed`) or latched.
- **Text button:** an ink label with no chrome, underlined on hover. Use it for Undo, Copy
  and Show again.
- **Pressed states:** everything shows it while held.
  - Primary: `brightness(.9)`.
  - Secondary: a `--rule` fill.
  - Switches, keys and chips latch to ink with a lit lamp.
- **Lamp:** an 8px square. Unlit, it's `--rule-strong` at 55%. Lit, it's yellow with a 1px
  ink edge.
- **Switch bank, key row, chip:** square cells joined on shared 1px `--rule-strong` borders.
  Each starts with a lamp. Pressed, a cell inverts to an ink fill with card-coloured text,
  and the lamp lights. Chips set values. An action that only looks like a choice is a
  capsule.
- **Segmented control:** for switching between views. Square segments are joined on shared
  borders, with no track. The selected segment is yellow, with an ink border drawn above its
  neighbours.
- **Search field:** square, 1px `--rule-strong` (ink on hover). The icon sits in its own
  cell behind a divider. On focus, the frame thickens to 2px ink and the icon cell fills
  yellow ("the lamp is lit"). A `/` key chip shows while the field isn't focused.
- **Select:** square, with a caret that flips while open. It opens the app's own menu list,
  never the OS one. In the list, the current row is yellow and the keyboard-highlighted row
  is `--strip-2`.
- **Checkbox and radio:** 16px with a 1.5px ink border. A checked box is an ink fill with a
  white ✓. A selected radio is an ink fill with a 6px yellow dot.
- **Tags and stamps:** 18px tall, square, micro caps, 6px padding.
  - Outline: 1px ink border, ink text (`IN PLAN`).
  - Solid: ink fill, white text (`FULL`, `ENROLLED ✓`).
  - Warning: 1px `--warn` border, `--warn` text.
  - Error: 1px `--danger` border, `--danger` text and ✕.
  - Urgent: yellow fill, ink border, plus an optional 10px hazard block of ink/yellow 45°
    stripes.
  - Tentative: 1px dashed `--rule-strong`, `--text-2` text.
  - Full sentences are never caps.
- **Panel / sheet:**
  - Header: a 40px `--strip` header containing a 22px fine-hatch block, then `// Title` in
    Grotesk 500 13px, and a white outline-circle close button on the right.
  - Title block: a `/`-separated breadcrumb in meta, the display title, and a body-l
    subtitle.
  - Sections: `▌Heading` (a 3×14px ink bar plus Grotesk 600 13px) over attribute rows with
    1px dashed `--rule` separators.
  - Actions: bottom, left-aligned, one primary.
  - A mono edge serial sits at the bottom.
- **Menus:** a `--strip` panel with a 1px `#2e2e2e` edge. Items are 32px, white 13px.
  Hovered items are `--strip-2`. The current item is yellow with ink text.
- **Tooltips:** a `--strip` panel with white 12px text and no arrow, offset 6px, kept 8px
  inside the window.
- **Toasts:** a `--strip` panel with a 4px left status bar (yellow for neutral, red for
  problems). Actions are text buttons in yellow ("Undo", "Fix").
- **Errors:** a `--danger-wash` strip with a 3px red left bar, a sentence saying what failed,
  and a "Try again" secondary capsule.
- **Loading:** a 3px yellow bar wipes across the top (scaleX), with "Loading …" underneath.

### Placement-grid states (the signature)

| State | Treatment |
|---|---|
| Placed | paint wash, 1px paint-line border, 4px solid paint strip, ink code text |
| Selected (one at most) | yellow fill, 1.5px ink border, ink strip |
| Preview ghost | card + 10% ink hatch, 1.5px dashed ink border, dashed strip, drawn on top |
| Ghost that clashes | dashed `--danger` border, red ✕ marks (8px, 2px stroke) at four corners |
| Clash region | `--danger` hatch at 55%, `mix-blend-mode: multiply` (dark: `screen`), red ✕ corners, `aria-hidden` |
| Moved-from | no fill, 1.5px dashed `--rule-strong`, its label struck through |
| Tentative / backup | card fill, dashed paint-line border |
| Blocked / reserved | sunken + neutral hatch, ink strip, never yellow |

The grid uses 1px `--rule` hour lines, dotted half-hour lines, and `+` registration marks
(7px, `--rule-strong`) on the frame's outer corners. Keyboard focus on a block shows four
L-shaped corner brackets (9px arms, 2px, offset 4px) instead of the ring.

### Charts

- The series is a 2px ink step line over a 10% ink wash.
- A capacity or limit is a 1px ink line with a label, and the zone past it is `--rule`
  hatch.
- The latest point is an 8px dot (magenta for "now") with a 2px card ring.
- Many past series are all 1.25px `--text-2` at 60%: highlight one and grey the rest, and
  never use a categorical palette for 10+ lines.
- A "your moment" marker is a 3px yellow bar with a 0.75px ink edge.
- The hover crosshair follows the pointer, with a `--strip` tooltip. Every chart has a table
  view and an `aria-label` summary.
- Never draw a chart from fewer than 2 points.

---

## 6. Detail layer (what makes it specific)

The rules come first:
- Use it only where there's no content: corners, empty space below lists, strips, the right
  third of yellow buttons, and empty states.
- Never put it under text or rows.
- Use one texture family per region.
- Per pixel, it's fainter than a `--rule` hairline.
- It never animates.
- It's `aria-hidden`, hidden in print and under `forced-colors`.

- **Contour lines ("mountain lines"):** generate your own SVG (seeded noise, then marching
  squares; every 5th level a 1.6px index line, the outermost level dotted). Render it as a
  CSS mask over a token, so one file themes everywhere:
  ```css
  .host { position: relative; isolation: isolate; }
  .host::before { content: ''; position: absolute; inset: 0; z-index: -1; pointer-events: none;
    background: var(--tex-ink);
    mask: url('/patterns/contour-corner.svg') left bottom / 620px auto no-repeat; }
  ```
  On strips use `rgb(255 255 255 / .085)`, faded in from the middle with a mask gradient. On
  yellow use `rgb(0 0 0 / .22)`.
- **Survey grid over a contour corner:**
  - 1.5px square dots on a 16px lattice, faded radially.
  - Two faint `+` marks, plus ruler ticks along the anchored edge.
  - It's dropped in regions under 200px tall. No text, ever.
- **Fine hatch block:** 22px of `rgb(255 255 255 / .28)` 1px lines at a 4px pitch, placed
  before `//` in panel headers.
- **Ghost type:** one per surface. It's a real name or state in Grotesk 700, outlined only
  (`-webkit-text-stroke: 1px` with ink at 12%), cropped by its container, and never under
  live text.
- **Real-data micro marks:**
  - A barcode made from real IDs (Code-39 style, 120×18px).
  - Day pips: 6px squares.
  - A slash meter: 10 skewed segments, 7×8px, `skewX(-30deg)`.
  - Mono edge serials.
- **One technical drawing** for the main empty state: an isometric line illustration with two
  stroke weights, hatch shading on one face, one yellow face, and `currentColor`.
- **Not used:** op-art bands, mesh terrain, dials, halftone, uniform dot fields, chevrons,
  slanted cards, flicker reveals, hazard stripes as fills, invented glyph scripts, fake
  paths or UIDs, and the tri-colour tick.
- **One exception, for chevrons:** a route on the map is a row of stemless arrowheads
  pointing the way it is travelled. There they carry real data (the direction), which is
  the test every mark has to pass. They stay thin (1.6 px), small (6 px) and still, and are
  not used as decoration anywhere else.

---

## 7. Writing

- Use plain sentence case and name things by what users see.
- Errors say what failed and what to do. Never apologise.
- `//` appears only in panel and screen titles. Never join items with middle dots.
- Never promise a forecast. Say what actually happened.

## 8. Accessibility

- Never use colour alone:
  - Conflicts get hatch, ✕ and text.
  - Selection gets yellow, an ink border and `aria-pressed`/`aria-selected`.
  - Deltas get a ▲/▼ glyph plus ink text.
- Focus is visible on everything. Hit targets are at least 32px on desktop and 44px on
  phones.
- Decorative marks are `aria-hidden`. Every chart has a text alternative.
- Layouts fit at 360–390px with no horizontal scroll.

## 9. Checklist per screen

1. Is yellow under 5%, only on the one selected thing, the primary action and urgent tags?
2. Are there no rounded cards, soft shadows, gradients or `·` strings?
3. Do numbers read as `value /max` readouts where they matter?
4. Is every value-holder square and everything pressable round, at the standard heights?
5. Can every state on the signature surface be told apart without colour?
6. Do light and dark both pass contrast, with dark using its own steps?
7. Does everything that animates in also animate out, and does reduced motion remove it?
8. Do magenta and mint appear only as tiny marks in their one role each?
9. Is every detail-layer element in empty space, faint, `aria-hidden`, and gone in print?
10. Is nothing taken from the game itself: name, logo, font, art or layout?
