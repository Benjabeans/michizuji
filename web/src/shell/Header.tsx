import { Moon, Redo2, Settings, Sun, Undo2 } from 'lucide-react';
import { datesInRange, formatMoney, totals } from '@shared';
import type { TripState } from '@shared';
import { redo, undo } from '../store/actions.ts';
import { useCanEdit } from '../store/live.ts';
import { useTrip } from '../store/trip.ts';
import { resolvedTheme, useUi } from '../store/ui.ts';
import type { Layout } from '../store/ui.ts';
import { IconButton, Readout, Segmented } from '../ui/index.ts';
import { AccountControl, useAccountShown } from './AccountMenu.tsx';
import { LiveStatus } from './LiveStatus.tsx';
import { TripMenu } from './TripMenu.tsx';

export function Header({ state, layout, canSplit }: { state: TripState; layout: Layout; canSplit: boolean }) {
  const { trip } = state;
  const day = useUi((s) => s.day);
  const theme = useUi((s) => s.theme);
  const setPrefs = useUi((s) => s.setPrefs);
  const openPanel = useUi((s) => s.openPanel);
  // Someone who can only look at a shared trip has nothing to take back.
  const canEdit = useCanEdit();
  const canUndo = useTrip((s) => s.past.length > 0) && canEdit;
  const canRedo = useTrip((s) => s.future.length > 0) && canEdit;
  // With a shared trip's status and the account on it, a phone's header is out of room: the
  // gear goes, as "Trip settings" is in the trip menu too.
  const shared = useTrip((s) => s.role !== null);
  const accountShown = useAccountShown();
  const crowded = shared || accountShown;

  const dates = datesInRange(trip.startDate, trip.endDate);
  const dayNo = day ? dates.indexOf(day) + 1 : 0;
  const sum = totals(state);
  const main = sum.perPerson[trip.currency] ?? 0;
  const others = Object.entries(sum.perPerson).filter(([currency, amount]) => currency !== trip.currency && amount > 0);
  const dark = resolvedTheme(theme) === 'dark';

  const layouts: { value: Layout; label: string }[] = canSplit
    ? [
        { value: 'plan', label: 'Plan' },
        { value: 'split', label: 'Split' },
        { value: 'map', label: 'Map' },
      ]
    : [
        { value: 'plan', label: 'Plan' },
        { value: 'map', label: 'Map' },
      ];

  return (
    <header className="no-print on-strip relative z-30 flex h-12 shrink-0 items-center gap-2 border-b border-strip-edge bg-strip px-3 text-on-strip sm:gap-3 lg:px-4">
      <span className="mark" data-color="teal" aria-hidden>
        <i />
        <i />
        <i />
      </span>
      <span className="hidden font-display text-[15px] font-semibold whitespace-nowrap lg:inline">Trip planner</span>

      {/* A grid, so the trip's name can shrink to fit beside how the shared trip stands. */}
      <div className="grid min-w-0 auto-cols-[minmax(0,auto)_auto] grid-flow-col items-center gap-2">
        <TripMenu state={state} />
        <LiveStatus />
      </div>

      {/* The controls keep their size; the trip's name is what gives way on a narrow screen. */}
      <div className="ml-auto flex shrink-0 items-center gap-2 sm:gap-4 lg:gap-5">
        <div className="hidden items-center gap-5 xl:flex">
          <Readout label="Day" value={dayNo || '–'} max={dates.length} size="H" srText={`Day ${dayNo} of ${dates.length}`} />
          {sum.bookable > 0 && <Readout label="Booked" value={sum.booked} max={sum.bookable} size="H" srText={`${sum.booked} of ${sum.bookable} bookings made`} />}
          {(main > 0 || others.length > 0) && (
            <Readout
              label="Per person"
              value={formatMoney(main, trip.currency)}
              size="H"
              after={
                others.length > 0 ? (
                  <small className="ml-1.5 text-[55%] font-medium text-on-strip-2">+ {others.map(([currency, amount]) => formatMoney(amount, currency)).join(' + ')}</small>
                ) : undefined
              }
            />
          )}
        </div>

        <Segmented label="Layout" variant="latch" options={layouts} value={layout} onChange={(value) => setPrefs({ layout: value })} />

        <div className="flex items-center gap-1.5">
          <IconButton label="Undo" tone="strip" disabled={!canUndo} onClick={undo}>
            <Undo2 aria-hidden />
          </IconButton>
          <IconButton label="Redo" tone="strip" disabled={!canRedo} onClick={redo} className="max-sm:hidden">
            <Redo2 aria-hidden />
          </IconButton>
          <IconButton label={dark ? 'Use the light theme' : 'Use the dark theme'} tone="strip" className="max-sm:hidden" onClick={() => setPrefs({ theme: dark ? 'light' : 'dark' })}>
            {dark ? <Sun aria-hidden /> : <Moon aria-hidden />}
          </IconButton>
          <IconButton label="Trip settings" tone="strip" className={crowded ? 'max-sm:hidden' : undefined} onClick={() => openPanel({ kind: 'settings' })}>
            <Settings aria-hidden />
          </IconButton>
          <AccountControl />
        </div>
      </div>
    </header>
  );
}
