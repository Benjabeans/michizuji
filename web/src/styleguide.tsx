import { StrictMode, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource-variable/space-grotesk/wght.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import './styles.css';
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Ellipsis,
  GripVertical,
  List,
  Map as MapIcon,
  MapPin,
  Moon,
  Pencil,
  Plus,
  Settings,
  Sun,
  Trash,
  Users,
} from 'lucide-react';
import {
  AttrRow,
  Avatar,
  CalBlock,
  CalWas,
  Capsule,
  Checkbox,
  Chip,
  ConflictBand,
  DayPips,
  DeltaGlyph,
  ExitGhost,
  Field,
  GhostType,
  IconButton,
  KeyRow,
  Lamp,
  LoadingBar,
  Mark,
  Menu,
  MenuDivider,
  MenuItem,
  Notice,
  PAINTS,
  PAINT_LABEL,
  Pin,
  Radio,
  Readout,
  SearchField,
  SectionHeading,
  Segmented,
  Select,
  SheetFrame,
  SheetHeader,
  SlashMeter,
  Stamp,
  StripChip,
  Switch,
  SwitchBank,
  TabBar,
  TextArea,
  TextButton,
  Texture,
  ToastCard,
  Toasts,
  Tooltip,
  pushToast,
} from './ui/index.ts';

type Theme = 'system' | 'light' | 'dark';

function applyTheme(t: Theme) {
  const root = document.documentElement;
  if (t === 'system') delete root.dataset.theme;
  else root.dataset.theme = t;
}

/** A titled section of the guide. */
function Section({ id, title, note, children }: { id: string; title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="border border-rule bg-card">
      <SheetHeader title={title} id={`${id}-h`} />
      <div className="p-4">
        {note && <p className="mb-4 max-w-[68ch] text-text-2">{note}</p>}
        {children}
      </div>
    </section>
  );
}

/** A labelled cell in a demo grid. */
function Demo({ label, children, className = '' }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={`flex min-w-0 flex-col gap-2 ${className}`}>
      <span className="micro text-text-2">{label}</span>
      <div className="flex min-w-0 flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

function Swatch({ name, token, edge = false }: { name: string; token: string; edge?: boolean }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span className={`size-8 shrink-0 border ${edge ? 'border-ink' : 'border-rule'}`} style={{ background: `var(${token})` }} aria-hidden />
      <span className="min-w-0">
        <span className="block font-medium">{name}</span>
        <span className="block font-mono text-[10.5px] text-text-2">{token}</span>
      </span>
    </div>
  );
}

function HeaderDemo({ theme, setTheme }: { theme: Theme; setTheme: (t: Theme) => void }) {
  const [layout, setLayout] = useState<'plan' | 'split' | 'map'>('split');
  const dark = theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  return (
    <header className="on-strip relative isolate flex min-h-12 flex-wrap items-center gap-x-4 gap-y-2 px-4 py-1.5">
      <Texture kind="strip" />
      <Mark name="Trip planner" paint="teal" />
      <Menu label="Trip: Japan 26/27" buttonClassName="tap" trigger={(open) => <StripChip open={open}>Japan 26/27</StripChip>}>
        {(close) => (
          <>
            <MenuItem current onClick={close}>
              Japan 26/27
            </MenuItem>
            <MenuItem onClick={close}>Tokyo weekend</MenuItem>
            <MenuDivider />
            <MenuItem onClick={close}>
              <Plus /> New trip
            </MenuItem>
          </>
        )}
      </Menu>
      <Segmented
        label="Layout"
        variant="latch"
        value={layout}
        onChange={setLayout}
        options={[
          { value: 'plan', label: 'Plan' },
          { value: 'split', label: 'Split' },
          { value: 'map', label: 'Map' },
        ]}
      />
      <div className="ml-auto flex flex-wrap items-center gap-x-6 gap-y-2">
        <Readout label="Day" value={7} max={14} size="H" meter={7 / 14} srText="Day 7 of 14" />
        <Readout label="Booked" value={4} max={9} size="H" srText="4 of 9 bookings made" />
        <Readout label="Per person" value="$2,986" size="H" />
        <span className="flex items-center gap-1">
          <Avatar name="Yui" paint="blue" />
          <Avatar name="Mina" paint="green" />
          <Avatar name="Jo" paint="ochre" />
          <span className="ml-1 text-[11.5px] text-on-strip-2">3 here</span>
        </span>
        <Capsule icon={<ArrowUpRight />}>Share</Capsule>
        <IconButton
          label={dark ? 'Use the light theme' : 'Use the dark theme'}
          tone="strip"
          onClick={() => setTheme(dark ? 'light' : 'dark')}
        >
          {dark ? <Sun aria-hidden /> : <Moon aria-hidden />}
        </IconButton>
      </div>
    </header>
  );
}

function TokensSection() {
  return (
    <Section id="tokens" title="Tokens" note="Neutrals, the one yellow (always with an ink edge on paper), status colours and the two tiny accents. Dark mode has its own steps.">
      <div className="grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-3">
        <Swatch name="Canvas" token="--canvas" />
        <Swatch name="Card" token="--card" />
        <Swatch name="Sunken" token="--sunken" />
        <Swatch name="Strip" token="--strip" />
        <Swatch name="Strip 2" token="--strip-2" />
        <Swatch name="Ink" token="--ink" />
        <Swatch name="Text 2" token="--text-2" />
        <Swatch name="Rule" token="--rule" />
        <Swatch name="Rule strong" token="--rule-strong" />
        <Swatch name="Signal" token="--signal" edge />
        <Swatch name="Danger" token="--danger" />
        <Swatch name="Danger fill" token="--danger-fill" />
        <Swatch name="Danger wash" token="--danger-wash" />
        <Swatch name="Ok" token="--ok" />
        <Swatch name="Warn" token="--warn" />
        <Swatch name="Notice" token="--notice" />
        <Swatch name="Now (magenta)" token="--accent-magenta" />
        <Swatch name="Live (mint)" token="--accent-mint" edge />
      </div>
      <SectionHeading className="mt-6">Paints</SectionHeading>
      <p className="mb-3 text-text-2">
        <code className="font-mono text-[12px]">data-color</code> sets <code className="font-mono text-[12px]">--paint</code>; wash (9%, 16% dark) and line (45%) are mixed from it.
      </p>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-3">
        {PAINTS.map((p) => (
          <div key={p} data-color={p} className="flex min-w-0 items-stretch gap-0 border border-paint-line bg-paint-wash">
            <span className="w-4 shrink-0 bg-paint" aria-hidden />
            <span className="px-2 py-1.5">
              <span className="block font-medium">{PAINT_LABEL[p]}</span>
              <span className="block font-mono text-[10.5px] text-text-2">{p}</span>
            </span>
          </div>
        ))}
      </div>
    </Section>
  );
}

function TypeSection() {
  return (
    <Section id="type" title="Type">
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline gap-x-4"><span className="type-micro w-24 shrink-0 text-text-2">micro</span><span className="type-micro">Readout label</span></div>
        <div className="flex flex-wrap items-baseline gap-x-4"><span className="type-micro w-24 shrink-0 text-text-2">meta</span><span className="type-meta">Secondary line, 11.5 / 1.35</span></div>
        <div className="flex flex-wrap items-baseline gap-x-4"><span className="type-micro w-24 shrink-0 text-text-2">body</span><span className="type-body">Default text, 13 / 1.45. Morning Market 函館朝市</span></div>
        <div className="flex flex-wrap items-baseline gap-x-4"><span className="type-micro w-24 shrink-0 text-text-2">body-l</span><span className="type-body-l">Panel body, 14 / 1.45</span></div>
        <div className="flex flex-wrap items-baseline gap-x-4"><span className="type-micro w-24 shrink-0 text-text-2">code</span><span className="type-code">K7QM-3XNP 17:00</span></div>
        <div className="flex flex-wrap items-baseline gap-x-4"><span className="type-micro w-24 shrink-0 text-text-2">title</span><span className="type-title">Mon 28</span></div>
        <div className="flex flex-wrap items-baseline gap-x-4"><span className="type-micro w-24 shrink-0 text-text-2">display</span><span className="type-display">Yoroniku Ebisu</span></div>
        <div className="flex flex-wrap items-baseline gap-x-4"><span className="type-micro w-24 shrink-0 text-text-2">readout</span><span className="type-readout">12<small className="text-[55%] text-text-2">{' /'}20</small></span></div>
        <div className="flex flex-wrap items-baseline gap-x-4"><span className="type-micro w-24 shrink-0 text-text-2">mono</span><span className="font-mono text-[10.5px] text-text-2">Last edited Dec 2, 06:53</span></div>
      </div>
    </Section>
  );
}

function ButtonsSection() {
  const [latched, setLatched] = useState(true);
  return (
    <Section id="buttons" title="Buttons" note="Square holds, round presses. One primary capsule per view. Every button shows a pressed state while held.">
      <div className="grid gap-5 sm:grid-cols-2">
        <Demo label="Capsules">
          <Capsule variant="primary" icon={<Plus />}>Add event</Capsule>
          <Capsule icon={<Check />}>Bookings</Capsule>
          <Capsule variant="danger">Delete</Capsule>
          <Capsule icon={<ArrowRight />} disabled>
            Move
          </Capsule>
        </Demo>
        <Demo label="Capsule as a link, pressed secondary">
          <Capsule href="https://maps.google.com" target="_blank" rel="noreferrer" icon={<ArrowUpRight />}>
            Open in Google Maps
          </Capsule>
          <Capsule aria-pressed={latched} onClick={() => setLatched(!latched)}>
            Show backups
          </Capsule>
        </Demo>
        <Demo label="Icon buttons 30, 26, 44">
          <IconButton label="Earlier days">
            <ChevronLeft />
          </IconButton>
          <IconButton label="Edit" size={26}>
            <Pencil />
          </IconButton>
          <IconButton label="Next day" size={44}>
            <ChevronRight />
          </IconButton>
          <IconButton label="Add event" size={44} tone="primary">
            <Plus />
          </IconButton>
        </Demo>
        <Demo label="Latched, quiet, disabled">
          <IconButton label="Show the list" aria-pressed={latched} onClick={() => setLatched(!latched)}>
            <List />
          </IconButton>
          <IconButton label="More" tone="quiet">
            <Ellipsis />
          </IconButton>
          <IconButton label="Delete" disabled>
            <Trash />
          </IconButton>
        </Demo>
        <Demo label="Text buttons">
          <TextButton>Undo</TextButton>
          <TextButton>
            <Copy className="size-3.5" aria-hidden /> Copy code
          </TextButton>
          <TextButton className="text-danger">Revoke</TextButton>
        </Demo>
        <Demo label="On a strip" className="on-strip -mx-1 p-2">
          <Capsule variant="primary" icon={<Check />}>Save</Capsule>
          <Capsule icon={<ArrowUpRight />}>Share</Capsule>
          <Capsule variant="strip">Cancel</Capsule>
          <IconButton label="Settings" tone="strip">
            <Settings />
          </IconButton>
          <TextButton className="text-signal">Undo</TextButton>
        </Demo>
      </div>
    </Section>
  );
}

function TagsSection() {
  return (
    <Section id="tags" title="Tags and stamps" note="18px, square, micro caps. Text is written in sentence case; CSS sets the caps.">
      <div className="flex flex-wrap items-center gap-2">
        <Stamp>In plan</Stamp>
        <Stamp kind="solid" check>
          Booked
        </Stamp>
        <Stamp kind="solid">Full</Stamp>
        <Stamp kind="warning">Needs booking</Stamp>
        <Stamp kind="error">Clash</Stamp>
        <Stamp kind="urgent">Opens in 4 days</Stamp>
        <Stamp kind="urgent" hazard>
          Book today
        </Stamp>
        <Stamp kind="tentative">No place yet</Stamp>
        <Stamp paint="rust">Meal</Stamp>
        <Stamp paint="teal">Transit</Stamp>
        <span className="vrule" aria-hidden />
        <span className="on-strip flex items-center gap-2 p-1.5">
          <Stamp>On map</Stamp>
          <Stamp kind="error">Clash</Stamp>
          <Stamp kind="urgent">Today</Stamp>
        </span>
      </div>
    </Section>
  );
}

function ControlsSection() {
  const [when, setWhen] = useState<'fixed' | 'part' | 'open'>('fixed');
  const [showBackups, setShowBackups] = useState(true);
  const [showKm, setShowKm] = useState(false);
  const [days, setDays] = useState<'fit' | '3' | '5' | '7'>('fit');
  const [parts, setParts] = useState<string[]>(['morning', 'evening']);
  const [chips, setChips] = useState<string[]>(['booked']);
  const [scope, setScope] = useState<'day' | 'trip'>('day');
  const [tab, setTab] = useState<'list' | 'map'>('list');
  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  return (
    <Section id="controls" title="Switches, keys, chips, segments" note="Chips and keys set values and latch to ink with a lit lamp. A segmented control switches between views; its selected segment is yellow.">
      <div className="grid gap-5 lg:grid-cols-2">
        <Demo label="Switch bank, one choice, filling the width" className="[&>div]:block">
          <SwitchBank label="How exact the time is" fill>
            <Switch on={when === 'fixed'} onClick={() => setWhen('fixed')}>
              Fixed time
            </Switch>
            <Switch on={when === 'part'} onClick={() => setWhen('part')}>
              Part of day
            </Switch>
            <Switch on={when === 'open'} onClick={() => setWhen('open')}>
              Open
            </Switch>
          </SwitchBank>
        </Demo>
        <Demo label="Switch bank, independent">
          <SwitchBank label="Day list">
            <Switch on={showBackups} onClick={() => setShowBackups(!showBackups)}>
              Show backups
            </Switch>
            <Switch on={showKm} onClick={() => setShowKm(!showKm)}>
              Distances
            </Switch>
          </SwitchBank>
        </Demo>
        <Demo label="Key row, one choice" className="[&>div]:block">
          <KeyRow
            label="Days side by side"
            value={days}
            onChange={setDays}
            options={[
              { value: 'fit', label: 'Fit' },
              { value: '3', label: '3' },
              { value: '5', label: '5' },
              { value: '7', label: '7' },
            ]}
          />
        </Demo>
        <Demo label="Key row, several" className="[&>div]:block">
          <KeyRow
            label="Parts of the day"
            selected={parts}
            onToggle={(v) => setParts(toggle(parts, v))}
            options={[
              { value: 'morning', label: 'Morning' },
              { value: 'midday', label: 'Midday' },
              { value: 'afternoon', label: 'Afternoon' },
              { value: 'evening', label: 'Evening' },
            ]}
          />
        </Demo>
        <Demo label="Chips, count block">
          <Chip on={chips.includes('booked')} onClick={() => setChips(toggle(chips, 'booked'))}>
            Booked
          </Chip>
          <Chip on={chips.includes('needed')} onClick={() => setChips(toggle(chips, 'needed'))}>
            Needs booking
          </Chip>
          <Chip on={false} disabled>
            Opens later
          </Chip>
          <span className="count-block" aria-label={`${chips.length} set`}>
            {chips.length}
          </span>
        </Demo>
        <Demo label="Segmented (view), tabs mode">
          <Segmented
            label="Map shows"
            value={scope}
            onChange={setScope}
            options={[
              { value: 'day', label: 'Day' },
              { value: 'trip', label: 'Trip' },
            ]}
          />
          <Segmented
            label="Places"
            mode="tabs"
            value={tab}
            onChange={setTab}
            options={[
              { value: 'list', label: 'List' },
              { value: 'map', label: 'Map' },
            ]}
          />
        </Demo>
        <Demo label="Lamps: unlit, lit, here now; live feed, stale, off">
          <Lamp />
          <Lamp on />
          <span className="flex items-center gap-2">
            Mina <Lamp on label="Here now" />
          </span>
          <span className="vrule" aria-hidden />
          <span className="feed-lamp" aria-hidden />
          <span className="feed-lamp" data-stale aria-hidden />
          <span className="feed-lamp" data-off aria-hidden />
        </Demo>
        <Demo label="On a strip" className="on-strip -mx-1 p-2">
          <Segmented
            label="Map shows"
            value={scope}
            onChange={setScope}
            options={[
              { value: 'day', label: 'Day' },
              { value: 'trip', label: 'Trip' },
            ]}
          />
          <Chip on={chips.includes('booked')} onClick={() => setChips(toggle(chips, 'booked'))}>
            Booked
          </Chip>
        </Demo>
      </div>
    </Section>
  );
}

function InputsSection() {
  const [title, setTitle] = useState('Yoroniku Ebisu');
  const [start, setStart] = useState('17:00');
  const [end, setEnd] = useState('19:30');
  const [cost, setCost] = useState('24,200x');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('booked');
  const [paint, setPaint] = useState('rust');
  const [each, setEach] = useState(true);
  const [clock, setClock] = useState('24');
  return (
    <Section id="inputs" title="Fields and choices" note="Fields are square, 32px (44px on phones). Focus thickens the frame and adds the yellow halo; the search field lights its icon cell instead.">
      <div className="grid gap-6 lg:grid-cols-2">
        <div>
          <SectionHeading>Event</SectionHeading>
          <AttrRow label="Title" labelFor="sg-title">
            <Field id="sg-title" value={title} onChange={(e) => setTitle(e.target.value)} className="w-56 max-w-full" />
          </AttrRow>
          <AttrRow label="Start" labelFor="sg-start">
            <Field id="sg-start" display value={start} onChange={(e) => setStart(e.target.value)} className="w-[76px]" />
            <span className="text-text-2">to</span>
            <Field aria-label="End" display value={end} onChange={(e) => setEnd(e.target.value)} className="w-[76px]" />
          </AttrRow>
          <AttrRow label="Cost" labelFor="sg-cost">
            <Field
              id="sg-cost"
              value={cost}
              onChange={(e) => setCost(e.target.value)}
              aria-invalid
              aria-describedby="sg-cost-err"
              className="w-32"
            />
          </AttrRow>
          <p id="sg-cost-err" className="mt-1 text-[11.5px] text-danger">
            Use a number, such as 24,200.
          </p>
          <AttrRow label="Status" labelFor="sg-status">
            <Select id="sg-status" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="none">No booking needed</option>
              <option value="needed">Needs booking</option>
              <option value="opens">Opens on a date</option>
              <option value="booked">Booked</option>
            </Select>
          </AttrRow>
          <AttrRow label="Colour" labelFor="sg-paint">
            <span data-color={paint} className="size-4 bg-paint" aria-hidden />
            <Select id="sg-paint" value={paint} onChange={(e) => setPaint(e.target.value)}>
              {PAINTS.map((p) => (
                <option key={p} value={p}>
                  {PAINT_LABEL[p]}
                </option>
              ))}
            </Select>
          </AttrRow>
          <AttrRow label="Reference" labelFor="sg-ref" last>
            <Field id="sg-ref" value="[booking number]" disabled className="w-40" />
          </AttrRow>
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <SectionHeading>Search</SectionHeading>
          <SearchField label="Search places" placeholder="Search places, or paste a Google Maps link" value={query} onChange={setQuery} hotkey />
          <SectionHeading>Notes</SectionHeading>
          <TextArea aria-label="Notes" defaultValue="Special course. Seated 17:00, table until 19:30." />
          <SectionHeading>Checkbox and radio</SectionHeading>
          <div className="flex flex-wrap gap-x-6">
            <Checkbox label="Cost is per person" checked={each} onChange={(e) => setEach(e.target.checked)} />
            <Checkbox label="Locked" disabled />
          </div>
          <div role="radiogroup" aria-label="Clock" className="flex flex-wrap gap-x-6">
            <Radio name="sg-clock" label="24-hour" checked={clock === '24'} onChange={() => setClock('24')} />
            <Radio name="sg-clock" label="12-hour" checked={clock === '12'} onChange={() => setClock('12')} />
            <Radio name="sg-clock" label="Disabled" disabled />
          </div>
        </div>
      </div>
    </Section>
  );
}

function ReadoutsSection() {
  return (
    <Section id="readouts" title="Readouts" note="Numbers are the heroes: value, thin space, /max at 55% in text 2. The optional meter is ink on paper, yellow on strips, red past the cap with a ✕.">
      <div className="flex flex-wrap items-end gap-8">
        <Readout label="Stops" value={10} size="S" />
        <Readout label="Booked" value={4} max={9} size="M" meter={4 / 9} />
        <Readout label="Used" value={2} max={6} size="L" />
        <Readout label="Planned" value="3 h 30" max="1 h 45" size="M" meter={1} over srText="3 h 30 planned in 1 h 45" />
        <div className="on-strip flex flex-wrap items-end gap-8 px-4 py-2">
          <Readout label="Day" value={7} max={14} size="H" meter={0.5} />
          <Readout label="Members" value={4} max={8} size="H" meter={1.2} over />
        </div>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3 text-text-2">
        <span className="flex items-center gap-1.5">
          <DeltaGlyph tone="good" /> <span className="text-ink">2 h more free time</span>
        </span>
        <span className="flex items-center gap-1.5">
          <DeltaGlyph tone="bad" /> <span className="text-ink">1.2 km further</span>
        </span>
        <span className="flex items-center gap-1.5">
          <DeltaGlyph tone="neutral" /> <span className="text-ink">Same day</span>
        </span>
      </div>
    </Section>
  );
}

function DayListSection() {
  return (
    <Section
      id="daylist"
      title="Day list: block states"
      note="The signature surface. Every state can be told apart without colour: yellow plus an ink border, hatch and dashes, ✕ marks, strike-through, and text."
    >
      <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
        <div className="min-w-0 border border-rule">
          <div className="on-strip flex items-start gap-2 px-3 py-2">
            <div>
              <div className="type-title">Mon 28</div>
              <div className="text-[11.5px] text-on-strip-2">Hakodate</div>
            </div>
            <Stamp className="ml-auto">On map</Stamp>
          </div>
          <div className="border-b border-rule p-2">
            <div className="cal-band" data-color="violet">
              <span className="micro">Stay</span>OMO5 Hakodate<span className="ml-auto text-[11.5px] text-text-2">night 2 /2</span>
            </div>
          </div>
          <div className="cal-list px-2 pb-4">
            <SectionHeading className="!mt-2 !mb-0.5">Morning</SectionHeading>
            <CalBlock paint="rust" time="6:00" title="Morning Market 函館朝市" num={1} />
            <CalBlock paint="blue" title="Kanemori Red Brick Warehouse" num={2} />
            <SectionHeading className="!mt-2 !mb-0.5">Midday</SectionHeading>
            <CalBlock paint="rust" title="Sumiyaki Okagesan" num={3}>
              <Stamp kind="warning">Needs booking</Stamp>
            </CalBlock>
            <CalBlock paint="rust" backup title="Sendai Chuka Soba Meiten" srText="Backup for Sumiyaki Okagesan" />
            <SectionHeading className="!mt-2 !mb-0.5">Sunset</SectionHeading>
            <CalBlock time="15:30" title="Mount Hakodate" meta="Sunset is about 16:00" num={4} selected />
            <SectionHeading className="!mt-2 !mb-0.5">Evening</SectionHeading>
            <CalBlock paint="rust" time="17:00" end="19:30" title="Yoroniku Ebisu" meta="$140 each" num={5} style={{ minHeight: 84 }}>
              <Stamp kind="solid" check>
                Booked
              </Stamp>
            </CalBlock>
            <div className="cal-gap">2 h free</div>
            <div className="cal-gap" data-warn>
              <Stamp kind="warning">Overfull</Stamp> 3 h 30 planned in 1 h 45
            </div>
            <CalBlock paint="magenta" time="0:30" nextDay title="Countdown, Shibuya" meta="2.4 km" num={6} selected={false} />
          </div>
        </div>

        <div className="cal-list min-w-0">
          <span className="micro text-text-2">Placed, with keyboard focus</span>
          <CalBlock paint="blue" time="9:00" title="Goryokaku Tower" meta="Opens 9:00" num={1} data-focus="" />
          <span className="micro mt-2 text-text-2">Hovered (linked to its pin)</span>
          <CalBlock paint="blue" title="Goryokaku Park" num={2} hover />
          <span className="micro mt-2 text-text-2">Preview ghost</span>
          <CalBlock paint="teal" ghost time="10:55" end="11:25" title="JR Yamagata to Sendai" srText="Preview" />
          <span className="micro mt-2 text-text-2">Ghost that clashes</span>
          <CalBlock paint="teal" ghost conflict time="12:00" end="13:30" title="Bus to Sendai" meta="Overlaps Ken-chan ramen" />
          <span className="micro mt-3 text-text-2">Clash region</span>
          <div className="cal-clash">
            <CalBlock paint="rust" conflict time="12:00" end="13:00" title="Ken-chan ramen" meta="Overlaps Kajo Park" />
            <CalBlock paint="blue" conflict time="12:30" end="14:00" title="Kajo Park" meta="Overlaps Ken-chan ramen" />
            <ConflictBand />
          </div>
        </div>

        <div className="cal-list min-w-0">
          <span className="micro text-text-2">Moved from</span>
          <CalWas time="13:15" title="Kajo Park" />
          <span className="micro mt-2 text-text-2">Tentative / backup</span>
          <CalBlock paint="blue" backup time="14:00" title="Museum of Art" srText="Backup for Hokuyo Museum" />
          <span className="micro mt-2 text-text-2">Blocked / reserved</span>
          <CalBlock blocked time="8:00" end="11:00" title="Flight to Hakodate" meta="Reserved" />
          <span className="micro mt-2 text-text-2">Long event (taller)</span>
          <CalBlock paint="blue" time="7:00" end="15:00" title="C109" meta="8 h" style={{ minHeight: 150 }} />
          <span className="micro mt-2 text-text-2">Phone row with a reorder handle</span>
          <div className="flex items-stretch gap-1">
            <CalBlock paint="blue" title="Orthodox Church" num={5} />
            <button type="button" className="tap grid w-8 shrink-0 place-items-center text-text-2 hover:text-ink" aria-label="Reorder Orthodox Church">
              <GripVertical className="size-3.5" aria-hidden />
            </button>
          </div>
          <span className="micro mt-2 text-text-2">Map pins: placed, selected, backup, candidate</span>
          <div className="flex items-center gap-3 py-1">
            <Pin n={1} paint="blue" />
            <Pin n={2} paint="rust" />
            <Pin n={9} selected />
            <Pin n={3} paint="blue" backup />
            <Pin candidate />
          </div>
        </div>
      </div>
    </Section>
  );
}

function SheetSection() {
  const [open, setOpen] = useState(true);
  const [when, setWhen] = useState<'fixed' | 'part' | 'open'>('fixed');
  const [status, setStatus] = useState('booked');
  return (
    <Section id="panel" title="Panel" note="The panel shell: // strip with the hatch block and close circle, title block, sections of attribute rows, actions, and a mono edge serial with real data. Close it to see the exit wipe.">
      <div className="relative h-[780px] max-w-[520px] border border-rule-strong">
        <ExitGhost id={open ? 'event' : null} layerClassName="absolute inset-0 pointer-events-none">
          {open && (
            <SheetFrame
              kind="Event"
              crumb="Wed 30 / Evening"
              title="Yoroniku Ebisu"
              sub="蕃 YORONIKU"
              ghost="Ebisu"
              onClose={() => setOpen(false)}
              actions={
                <>
                  <Capsule variant="primary" icon={<Check />}>Save</Capsule>
                  <Capsule icon={<ArrowRight />}>Move to another day</Capsule>
                  <Capsule variant="danger">Delete</Capsule>
                </>
              }
              serial="Last edited Dec 2, 06:53"
            >
              <div className="flex flex-wrap gap-1.5">
                <Stamp paint="rust">Meal</Stamp>
                <Stamp kind="solid" check>
                  Booked
                </Stamp>
              </div>
              <SectionHeading className="!mt-4">When</SectionHeading>
              <SwitchBank label="How exact the time is" fill>
                <Switch on={when === 'fixed'} onClick={() => setWhen('fixed')}>
                  Fixed time
                </Switch>
                <Switch on={when === 'part'} onClick={() => setWhen('part')}>
                  Part of day
                </Switch>
                <Switch on={when === 'open'} onClick={() => setWhen('open')}>
                  Open
                </Switch>
              </SwitchBank>
              <AttrRow label="Takes about">
                <span className="type-code">2 h 30</span>
              </AttrRow>
              <AttrRow label="In your time (Pacific)" last>
                Wed 00:00 to 02:30
              </AttrRow>
              <SectionHeading>Where</SectionHeading>
              <AttrRow label="Place">Yoroniku Ebisu, Ebisu, Tokyo</AttrRow>
              <AttrRow label="On the map" last>
                <Pin n={2} selected />
                <a className="link" href="https://maps.google.com" target="_blank" rel="noreferrer">
                  Open in Google Maps
                </a>
              </AttrRow>
              <SectionHeading>Booking</SectionHeading>
              <AttrRow label="Status" labelFor="sg-sheet-status">
                <Select id="sg-sheet-status" value={status} onChange={(e) => setStatus(e.target.value)}>
                  <option value="none">No booking needed</option>
                  <option value="needed">Needs booking</option>
                  <option value="booked">Booked</option>
                </Select>
              </AttrRow>
              <AttrRow label="Reference">
                <span className="font-mono">[booking number]</span>
              </AttrRow>
              <AttrRow label="Cost" last>
                <span>
                  <span className="type-code">¥24,200</span> each
                </span>
              </AttrRow>
            </SheetFrame>
          )}
        </ExitGhost>
        {!open && (
          <div className="grid h-full place-items-center">
            <Capsule onClick={() => setOpen(true)} icon={<ArrowRight />}>
              Open the panel
            </Capsule>
          </div>
        )}
      </div>
    </Section>
  );
}

function FloatingSection() {
  return (
    <Section id="floating" title="Menus, tooltips, toasts" note="Floating layers are --strip panels with the float shadow. They fade in over 120ms and fade back out.">
      <div className="grid gap-6 md:grid-cols-3">
        <Demo label="Menu (live, and drawn open)" className="[&>div]:items-start">
          <Menu
            label="Event actions"
            buttonClassName="tap grid size-[30px] place-items-center rounded-full border border-rule-strong hover:border-ink aria-expanded:border-ink aria-expanded:bg-ink aria-expanded:text-card"
            trigger={() => <Ellipsis className="size-4" aria-hidden />}
          >
            {(close) => (
              <>
                <MenuItem onClick={close}>
                  <Pencil /> Edit
                </MenuItem>
                <MenuItem onClick={close}>
                  <Copy /> Duplicate
                </MenuItem>
                <MenuDivider />
                <MenuItem danger onClick={close}>
                  <Trash /> Delete
                </MenuItem>
              </>
            )}
          </Menu>
          <div role="menu" aria-label="Status (drawn open)" className="on-strip menu-panel w-56">
            <MenuItem checked={false} onClick={() => {}}>
              No booking needed
            </MenuItem>
            <MenuItem checked onClick={() => {}}>
              Booked
            </MenuItem>
            <MenuItem checked={false} onClick={() => {}}>
              Needs booking
            </MenuItem>
            <MenuDivider />
            <MenuItem danger onClick={() => {}}>
              <Trash /> Delete
            </MenuItem>
          </div>
        </Demo>
        <Demo label="Tooltip (hover or focus), and drawn" className="[&>div]:items-start">
          <Tooltip content="Seat counts refresh every minute." focusable>
            <Readout label="Stops" value={10} size="S" />
          </Tooltip>
          <span className="on-strip menu-panel w-max max-w-60 px-2.5 py-1.5 text-[12px] leading-snug">Stop 9, at 15:30. Open in Google Maps from the panel.</span>
        </Demo>
        <Demo label="Toasts (drawn), and a live one" className="[&>div]:flex-col [&>div]:items-stretch">
          <ToastCard toast={{ id: -1, tone: 'neutral', message: 'Moved Dinner to 18:30.', action: { label: 'Undo', run: () => {} } }} onDismiss={() => {}} />
          <ToastCard toast={{ id: -2, tone: 'danger', message: 'Kajo Park now overlaps Ken-chan ramen.', action: { label: 'Fix', run: () => {} } }} onDismiss={() => {}} />
          <span>
            <Capsule
              onClick={() =>
                pushToast({ tone: 'neutral', message: 'Deleted Soup Curry Begirama.', action: { label: 'Undo', run: () => pushToast({ tone: 'ok', message: 'Restored Soup Curry Begirama.' }) } })
              }
            >
              Show a toast
            </Capsule>
          </span>
        </Demo>
      </div>
    </Section>
  );
}

function StatusSection() {
  return (
    <Section id="status" title="Errors and loading">
      <div className="grid gap-6 md:grid-cols-2">
        <Notice className="self-start" title="The trip didn't load." onRetry={() => pushToast({ tone: 'neutral', message: 'Trying again.' })}>
          The server didn't answer. Check the connection, then try again.
        </Notice>
        <div className="flex flex-col gap-4">
          <div className="border border-rule">
            <SheetHeader title="Map" />
            <LoadingBar label="Loading the map …" />
          </div>
          <Notice tone="warn">Two events on Dec 31 have no place yet.</Notice>
        </div>
      </div>
    </Section>
  );
}

function DetailSection() {
  return (
    <Section id="detail" title="Detail layer" note="Only in empty space, fainter than a hairline, aria-hidden, gone in print and forced colours.">
      <div className="grid gap-6 md:grid-cols-2">
        <div className="relative isolate h-64 overflow-hidden border border-rule bg-card">
          <Texture kind="corner" mat />
          <span className="pointer-events-none absolute inset-x-0 bottom-0 h-full overflow-hidden" aria-hidden>
            <GhostType className="right-[-8px] bottom-[-0.18em] text-[120px]">Hakodate</GhostType>
          </span>
          <p className="relative max-w-[30ch] p-4 text-text-2">Nothing planned for this day yet. Drag a place here from the tray.</p>
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <SheetHeader title="Strip with contour and hatch block" />
          <Demo label="Day pips (days 6 to 9 of 14 showing)">
            <DayPips days={Array.from({ length: 14 }, (_, i) => i >= 5 && i <= 8)} label="Days 6 to 9 of 14 are showing" />
          </Demo>
          <Demo label="Slash meter">
            <SlashMeter value={2} max={6} />
            <span className="text-text-2">2 /6 uses</span>
          </Demo>
          <Demo label="Avatars on paint">
            {PAINTS.map((p, i) => (
              <Avatar key={p} name={['Yui', 'Mina', 'Kai', 'Jo', 'Tomo', 'Rin', 'Sora', 'Aki', 'Nao', 'Emi'][i]!} paint={p} />
            ))}
            <Avatar name="Yui" paint="blue" size="lg" label="Yui" />
          </Demo>
        </div>
      </div>
    </Section>
  );
}

function PhoneSection() {
  const [tab, setTab] = useState<'plan' | 'map' | 'places' | 'trip'>('plan');
  return (
    <Section id="phone" title="Phone pieces" note="On phones every control is 44px: capsules, fields, selects, switches, keys, segments and menu items grow below 1024px; small circles get a 44px hit area.">
      <div className="max-w-[390px] border border-rule">
        <div className="flex items-center gap-2 border-b border-rule bg-card px-2 py-1.5">
          <IconButton label="Previous day" size={44}>
            <ChevronLeft />
          </IconButton>
          <div className="flex-1 text-center">
            <div className="type-title">Mon 28</div>
            <div className="text-[11.5px] text-text-2">Hakodate</div>
          </div>
          <IconButton label="Next day" size={44}>
            <ChevronRight />
          </IconButton>
          <IconButton label="Add event" size={44} tone="primary">
            <Plus className="!size-5" />
          </IconButton>
        </div>
        <TabBar
          label="Sections"
          value={tab}
          onChange={setTab}
          items={[
            { value: 'plan', label: 'Plan', icon: <List aria-hidden /> },
            { value: 'map', label: 'Map', icon: <MapIcon aria-hidden /> },
            { value: 'places', label: 'Places', icon: <MapPin aria-hidden />, badge: 5 },
            { value: 'trip', label: 'Trip', icon: <Users aria-hidden /> },
          ]}
        />
      </div>
    </Section>
  );
}

function Guide() {
  const [theme, setThemeState] = useState<Theme>(() => {
    const t = document.documentElement.dataset.theme;
    return t === 'light' || t === 'dark' ? t : 'system';
  });
  const setTheme = (t: Theme) => {
    applyTheme(t);
    setThemeState(t);
  };
  return (
    <>
      <HeaderDemo theme={theme} setTheme={setTheme} />
      <main className="mx-auto flex max-w-[1240px] flex-col gap-6 px-3 py-6 sm:px-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-[11.5px] text-text-2">Trip planner / Style guide</p>
            <h1 className="type-display mt-0.5">Style guide</h1>
            <p className="mt-1 max-w-[60ch] text-[14px] text-text-2">Every primitive and block state, in light and dark. Components live in src/ui; classes in src/styles.css.</p>
          </div>
          <Segmented
            label="Theme"
            value={theme}
            onChange={setTheme}
            options={[
              { value: 'system', label: 'System' },
              { value: 'light', label: 'Light' },
              { value: 'dark', label: 'Dark' },
            ]}
          />
        </div>
        <TokensSection />
        <TypeSection />
        <ButtonsSection />
        <TagsSection />
        <ControlsSection />
        <InputsSection />
        <ReadoutsSection />
        <DayListSection />
        <SheetSection />
        <FloatingSection />
        <StatusSection />
        <DetailSection />
        <PhoneSection />
      </main>
      <Toasts className="bottom-4" />
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Guide />
  </StrictMode>,
);
