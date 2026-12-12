# ui

Building blocks for every screen. Import from `./ui/index.ts`. Tokens, classes and states live
in `../styles.css`. The kitchen-sink page is `/styleguide.html` (dev server only).

Rules: one yellow, as a fill with an ink edge on paper. Square holds (fields, keys, switches,
tags, blocks), round presses (capsules, icon buttons). No gradients, glow, blur or soft cards.
Sentence case everywhere (CSS does the caps on micro labels). Exits mirror entrances. Controls
are 44px on phones (`h-11 lg:h-8`, plus `.tap` to grow a small circle's hit area).

## Components

| Import | Props |
| --- | --- |
| `Capsule` | `variant?: 'primary' \| 'secondary' \| 'danger' \| 'strip'`, `icon?: ReactNode` (trailing circle; danger defaults to ✕, `null` for none), `href?` (renders `<a>`), plus button or anchor props |
| `Chip` | `on: boolean`, `icon?`, plus button props. Latches to ink with a lit lamp |
| `TextButton` | button props. Underlines on hover |
| `IconButton` | `label: string` (required), `children` (icon), `tone?: 'default' \| 'strip' \| 'quiet' \| 'primary'`, `size?: 30 \| 26 \| 44`, `small?` (same as 26), plus button props. `aria-pressed` or `data-pressed` latch it |
| `Stamp` | `kind?: 'outline' \| 'solid' \| 'warning' \| 'error' \| 'urgent' \| 'tentative'`, `check?`, `hazard?` (urgent only), `paint?: Paint` (4px paint edge), `title?`, `className?` |
| `Lamp` | `on?`, `label?` (when it means something on its own), `className?` |
| `SwitchBank` | `label: string`, `fill?` (switches share the width), `children` (`Switch`es) |
| `Switch` | `on: boolean`, `expanded?` (makes it a disclosure), plus button props |
| `KeyRow` | `label`, `options: KeyOption[]`, then either `value` + `onChange(v)` (one choice) or `selected[]` + `onToggle(v)` (several) |
| `Segmented` | `label`, `options: Segment[]`, `value`, `onChange(v)`, `mode?: 'toggle' \| 'tabs'`, `variant?: 'signal' \| 'latch'` (latch = ink fill, for the header) |
| `Field` | input props, `display?` (Space Grotesk numerals for times and amounts). `aria-invalid` draws the error frame |
| `TextArea` | textarea props |
| `SearchField` | `label` (required), `value`, `onChange(value: string)`, `hotkey?` (`/` focuses it; shows the chip), `inputRef?`, plus input props |
| `Select` | `value`, `onChange(e)` (reads `e.target.value`), `<option>` children, `id?`, `aria-label?`, `disabled?`, `trigger?(selected, open)` (custom closed look), `buttonClassName?` |
| `Checkbox`, `Radio` | `label: ReactNode`, plus input props |
| `Readout` | `label?`, `value`, `max?` (draws `value /max`), `unit?`, `size?: 'S' \| 'H' \| 'M' \| 'L'` (H = header), `meter?: number` (0..1), `over?` (red + ✕), `srText?` (replaces the visual for screen readers), `after?` |
| `SectionHeading` | `children`, `action?`, `as?: 'h2' \| 'h3' \| 'h4'`, `id?` |
| `AttrRow` | `label`, `labelFor?` (makes the label a `<label>`), `last?` (no dashed rule), `children` |
| `SheetHeader` | `title`, `onClose?`, `closeLabel?`, `id?`, `headingRef?`, `children?` (extra controls on the strip) |
| `SheetFrame` | `kind` (strip title), `title`, `crumb?`, `sub?`, `ghost?` (ghost type word), `headerExtra?`, `actions?` (pinned footer), `serial?` (mono edge line), `filler?`, `onClose?`, `closeLabel?`, `headingRef?`, `children` |
| `ExitGhost` | `id: string \| null`, `layerClassName`, `children`. Plays `data-exit` exits on the last frame |
| `Menu` | `label`, `trigger(open)`, `children(close)`, `align?: 'left' \| 'right'`, `buttonClassName?` |
| `Dialog` | `open`, `title` (strip title), `onClose`, `actions?` (bottom row), `children`. The browser's modal `<dialog>`, on the body; Escape stops there. Focus starts on `[data-autofocus]` |
| `ConfirmDialog` | `open`, `title`, `confirmLabel`, `cancelLabel?`, `onConfirm()` (may be async; its error shows in the dialog), `onClose`, `children`. A danger capsule and the safe choice, which has the focus |
| `MenuItem` | `onClick`, `children`, `danger?`, `disabled?`, `current?` (yellow row), `checked?` (radio item) |
| `MenuDivider` | none |
| `Tooltip` | `content`, `children`, `focusable?` (wrap a non-focusable child), `className?` |
| `FloatTip` | `anchor: RefObject`, `at?` (0..1 along the anchor), `leaving?`, `children`. The bare floating tip |
| `Toasts` | `className?` (bottom offset). Mount once |
| `ToastCard` | `toast`, `leaving?`, `onDismiss`. One drawn toast |
| `pushToast` | `({ tone: 'neutral' \| 'ok' \| 'warn' \| 'danger', message, action?: { label, run } }) => id`. Also `dismissToast(id)`, `useToasts` |
| `Notice` | `title?`, `children?`, `tone?: 'danger' \| 'warn'`, `onRetry?`, `retryLabel?` |
| `LoadingBar` | `label?`. Put it right under a strip |
| `Mark` | `name?`, `paint?: Paint` (third bar) |
| `StripChip` | `children`, `open?`, `caret?`. A trigger look for `Menu` or `Select` on the header |
| `TabBar` | `label`, `items: TabItem[]` (`value`, `label`, `icon`, `badge?`, `alert?`), `value`, `onChange(v)`. Phone bottom bar |
| `Avatar` | `name`, `paint: Paint`, `size?: 'md' \| 'lg'`, `label?`. Also `initialOf(name)` |
| `GoogleButton` | button props. "Sign in with Google" drawn to Google's branding (white or dark, grey edge, the colour G), not a capsule. Also `GoogleMark` |
| `CalBlock` | `title`, `paint?`, `time?`, `end?`, `nextDay?`, `meta?`, `num?`, `selected?`, `ghost?`, `conflict?`, `backup?`, `blocked?`, `hover?`, `fresh?`, `srText?`, `children?` (stamps on the second line), plus button props |
| `CalWas` | `title`, `time?`. Where a moved block was |
| `ConflictBand` | `severity?: 'error' \| 'warning'`, `style?`. Inside a `.cal-clash` wrapper |
| `Pin` | `n?`, `paint?`, `selected?`, `backup?`, `candidate?` |
| `Texture` | `kind: 'strip' \| 'sheet' \| 'corner'`, `flip?`, `small?`, `mat?` |
| `GhostType` | `children: string`, `className?`, `style?` |
| `HatchBlock` | none |
| `DayPips` | `days: boolean[]`, `label?` |
| `SlashMeter` | `value`, `max` |
| `XGlyph` | `className?`, `style?`, `label?` (else aria-hidden) |
| `XMarks` | none. Four ✕ corners for a clashing ghost |
| `DeltaGlyph` | `tone: 'good' \| 'bad' \| 'neutral'` |
| `PAINTS`, `Paint`, `PAINT_LABEL`, `PAINT_HEX`, `isPaint` | The 10 paints, labels, hex per theme (for the map) |
| `reducedMotion()` | true when the user asks for less motion |

## Classes for direct use

Scopes
- `.on-strip`: dark strip surface (header, panel strip, menus, toasts). Re-points ink, rules, focus ring, meter, wash and paints.
- `.on-signal`: content on a yellow fill.
- `[data-color='blue' | 'green' | 'magenta' | 'ochre' | 'teal' | 'rust' | 'violet' | 'olive' | 'cerulean' | 'rose']`: sets `--paint`, `--paint-wash`, `--paint-line`. Use with `bg-paint`, `bg-paint-wash`, `border-paint-line`, `text-paint`.

Type and small utilities
- `type-micro`, `type-meta`, `type-body`, `type-body-l`, `type-code`, `type-title`, `type-display`, `type-readout`
- `micro` (caps label), `tnum`, `hatch` (45deg ink hatch), `rule-dash` (dashed bottom rule)
- `.tap` (44px hit area on phones), `.scroll-thin`, `.link`, `.ring-within`, `.no-print`, `.vrule`

Controls
- `.field` (with `data-display`, `aria-invalid`), `textarea.field`
- `.search-field` > `.search-field-icon`, `input`, `.search-field-clear`, `.key-chip`
- `.checkbox`, `.radio`, `.check-row`
- `.switch-bank` (`data-fill`) > `.switch`; `.key-row` > `.key`; `.chip`; `.count-block`
- `.lamp` (`data-on`), `.feed-lamp` (`data-stale`, `data-off`)
- `.tag` (`data-kind`: solid, warning, error, urgent, tentative; `data-hazard`; `data-color`)
- `.meter` (`data-over`), `.pips`, `.slash-meter`
- `.mark` > `.mark-bar` x3; `.strip-chip` (`data-open`); `.avatar` (`data-size='lg'`)
- `.menu-panel` (on an `.on-strip` element)

Day list
- `.cal-list`: column of rows, 4px gap; backups indent 16px.
- `.cal-block` > `.cal-time` (`small` for the end, `sup` for +1, `.cal-or`), `.cal-body` > `.cal-title`, `.cal-meta`; `.cal-num`; `.cal-alert`; `.cal-grip`; `.cal-brk` (focus brackets).
- States on `.cal-block`: `data-selected`, `data-ghost`, `data-ghost` + `data-conflict='error'`, `data-status='backup'`, `data-kind='block'`, `data-hover`, `data-focus` (brackets without focus), `data-fresh`, `data-color`.
- `.cal-was` > `.cal-was-label` (moved from); `.cal-clash` + `.conflict-band` (`data-severity='warning'`) and `.xmark`.
- `.cal-gap` (`data-warn`), `.cal-band` (stay band, takes `data-color`).
- `.pin` (`data-color`, `data-selected`, `data-status='backup'`, `data-candidate`).

Detail layer (aria-hidden, hidden in print and forced colours)
- `.tex` + `.tex-strip` / `.tex-sheet` / `.tex-corner` (`data-flip`, `data-size='sm'`), `.tex[data-mat]`, `.tex-mat`, `.cap-tex`, `.hatch-block`, `.ghost-type`

Motion
- `.wipe` (220ms in), `.fade-in` (120ms), `.fade-out` (120ms), `data-exit='wipe' | 'fade' | 'backdrop'` with `ExitGhost`, `.load-bar`. All zeroed under reduced motion.
