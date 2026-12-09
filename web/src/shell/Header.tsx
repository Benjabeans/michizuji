import { ChevronDown, Download, FolderOpen, LogOut, Moon, Redo2, Settings, Sun, Undo2 } from 'lucide-react';
import { datesInRange, formatMoney, totals } from '@shared';
import type { TripState } from '@shared';
import { downloadTrip, pickTripFile } from '../lib/files.ts';
import { redo, undo } from '../store/actions.ts';
import { notify } from '../store/notify.ts';
import { tripFileOf, useTrip } from '../store/trip.ts';
import { resolvedTheme, useUi } from '../store/ui.ts';
import type { Layout } from '../store/ui.ts';
import { IconButton, Menu, MenuDivider, MenuItem, Readout, Segmented, dismissProblems } from '../ui/index.ts';

async function openAnother() {
  try {
    const file = await pickTripFile();
    if (!file) return;
    useTrip.getState().open(file);
    // A file that would not open before has been put right: what was wrong with it no longer is.
    dismissProblems();
  } catch (err) {
    notify({ text: err instanceof Error ? err.message : 'Could not open that file', tone: 'error' });
  }
}

export function Header({ state, layout, canSplit }: { state: TripState; layout: Layout; canSplit: boolean }) {
  const { trip } = state;
  const day = useUi((s) => s.day);
  const theme = useUi((s) => s.theme);
  const setPrefs = useUi((s) => s.setPrefs);
  const openPanel = useUi((s) => s.openPanel);
  const canUndo = useTrip((s) => s.past.length > 0);
  const canRedo = useTrip((s) => s.future.length > 0);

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

      <Menu
        label={`Trip: ${trip.name}`}
        trigger={(open) => (
          <span className="strip-chip" data-open={open || undefined}>
            <span className="truncate">{trip.name}</span>
            <ChevronDown aria-hidden />
          </span>
        )}
      >
        {(close) => (
          <>
            <MenuItem
              onClick={() => {
                close();
                openPanel({ kind: 'settings' });
              }}
            >
              <Settings aria-hidden />
              Trip settings
            </MenuItem>
            <MenuItem
              onClick={() => {
                close();
                downloadTrip(tripFileOf(state));
              }}
            >
              <Download aria-hidden />
              Save a copy as a file
            </MenuItem>
            <MenuDivider />
            <MenuItem
              onClick={() => {
                close();
                void openAnother();
              }}
            >
              <FolderOpen aria-hidden />
              Open a trip file
            </MenuItem>
            <MenuItem
              onClick={() => {
                close();
                useTrip.getState().close();
              }}
            >
              <LogOut aria-hidden />
              Close this trip
            </MenuItem>
          </>
        )}
      </Menu>

      <div className="ml-auto flex min-w-0 items-center gap-4 lg:gap-5">
        <div className="hidden items-center gap-5 xl:flex">
          <Readout label="Day" value={dayNo || '–'} max={dates.length} size="H" srText={`Day ${dayNo} of ${dates.length}`} />
          {sum.bookable > 0 && (
            <Readout label="Booked" value={sum.booked} max={sum.bookable} size="H" srText={`${sum.booked} of ${sum.bookable} bookings made`} />
          )}
          {(main > 0 || others.length > 0) && (
            <Readout
              label="Per person"
              value={formatMoney(main, trip.currency)}
              size="H"
              after={
                others.length > 0 ? (
                  <small className="ml-1.5 text-[55%] font-medium text-on-strip-2">
                    + {others.map(([currency, amount]) => formatMoney(amount, currency)).join(' + ')}
                  </small>
                ) : undefined
              }
            />
          )}
        </div>

        <Segmented
          label="Layout"
          variant="latch"
          options={layouts}
          value={layout}
          onChange={(value) => setPrefs({ layout: value })}
        />

        <div className="flex items-center gap-1.5">
          <IconButton label="Undo" tone="strip" disabled={!canUndo} onClick={undo}>
            <Undo2 aria-hidden />
          </IconButton>
          <IconButton label="Redo" tone="strip" disabled={!canRedo} onClick={redo} className="max-sm:hidden">
            <Redo2 aria-hidden />
          </IconButton>
          <IconButton
            label={dark ? 'Use the light theme' : 'Use the dark theme'}
            tone="strip"
            className="max-sm:hidden"
            onClick={() => setPrefs({ theme: dark ? 'light' : 'dark' })}
          >
            {dark ? <Sun aria-hidden /> : <Moon aria-hidden />}
          </IconButton>
          <IconButton label="Trip settings" tone="strip" onClick={() => openPanel({ kind: 'settings' })}>
            <Settings aria-hidden />
          </IconButton>
        </div>
      </div>
    </header>
  );
}
