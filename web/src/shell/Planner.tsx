import { useEffect, useMemo } from 'react';
import type { CSSProperties } from 'react';
import { datesInRange, hopOf, nowInZone, openEnd, transportOf } from '@shared';
import type { TripState } from '@shared';
import { useWidth } from '../lib/useSize.ts';
import { changesHeadline } from '../panels/ChangesPanel.tsx';
import { PanelHost } from '../panels/PanelHost.tsx';
import { PlanPane } from '../plan/PlanPane.tsx';
import { tripNeeds, wantTravel } from '../routes/travel.ts';
import { useTripState, useUpgrade } from '../store/trip.ts';
import { SPLIT_MIN_WIDTH, useUi } from '../store/ui.ts';
import type { Panel } from '../store/ui.ts';
import { TextButton } from '../ui/index.ts';
import { Header } from './Header.tsx';
import { LiveBar } from './LiveStatus.tsx';
import { MapPane } from './MapPane.tsx';
import { COLUMN_WIDTH, seatFor } from './seat.ts';
import { clampSplit, useSplit } from './useSplit.ts';
import './seat.css';

function panelHasSubject(state: TripState, panel: Panel): boolean {
  if (!panel) return false;
  switch (panel.kind) {
    case 'event':
      return !!state.events[panel.id];
    case 'place':
      return !!state.places[panel.id];
    case 'stay':
      return !!state.stays[panel.id];
    case 'day':
      return panel.date >= state.trip.startDate && panel.date <= state.trip.endDate;
    case 'transport':
      // The stretch it is about still runs, its transport is still saved somewhere to be
      // edited, or it is about an end of the day that lies outside the plan.
      return hopOf(state, panel.owner) !== null || transportOf(state, panel.owner) !== null || openEnd(state, panel.owner) !== null;
    case 'changes':
    case 'settings':
    case 'share':
      return true;
  }
}

/**
 * A line under the header while there is something to read about this trip: it was saved
 * before transport became its own thing, and was changed to fit when it was opened.
 */
function ChangesBar({ tripId }: { tripId: string }) {
  const notes = useUpgrade((s) => s.notes[tripId]);
  const count = notes?.length ?? 0;
  const open = useUi((s) => s.panel?.kind === 'changes');
  if (count === 0) return null;
  return (
    <div className="no-print flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-b border-warn bg-[color-mix(in_oklab,var(--warn)_10%,var(--card))] px-4 py-2 text-[13px]" role="status">
      <p className="min-w-0 flex-1">
        <span className="font-semibold">{changesHeadline(notes)}.</span>{' '}
        <span className="text-text-2">
          {count === 1 ? '1 thing in this trip was changed to fit.' : `${count} things in this trip were changed to fit.`}
        </span>
      </p>
      <TextButton aria-expanded={open} onClick={() => useUi.getState().openPanel(open ? null : { kind: 'changes' })}>
        See what changed
      </TextButton>
    </div>
  );
}

export function Planner() {
  const state = useTripState();
  const { trip } = state;
  const layoutPref = useUi((s) => s.layout);
  const split = useUi((s) => s.split);
  const openPanel = useUi((s) => s.panel);
  const selectedId = useUi((s) => s.selectedId);
  const picking = useUi((s) => s.pinFor !== null);
  const day = useUi((s) => s.day);
  const [sizeRef, width] = useWidth<HTMLDivElement>();
  const { container, handle } = useSplit();

  const layout = layoutPref === 'split' && width > 0 && width < SPLIT_MIN_WIDTH ? 'plan' : layoutPref;

  // Start on today when the trip is under way, otherwise on its first day.
  const dates = useMemo(() => datesInRange(trip.startDate, trip.endDate), [trip.startDate, trip.endDate]);
  useEffect(() => {
    if (day && dates.includes(day)) return;
    const today = nowInZone(trip.tz).date;
    useUi.getState().setDay(dates.includes(today) ? today : dates[0]!);
  }, [day, dates, trip.tz]);

  // The travel between stops is looked up in the background: the day on screen first, then the
  // rest of the trip. It waits for a pause in the editing, so a time being typed asks once.
  const autoTravel = useUi((s) => s.autoTravel);
  useEffect(() => {
    if (!autoTravel) return wantTravel([]);
    const timer = setTimeout(() => wantTravel(tripNeeds(state, day)), 700);
    return () => clearTimeout(timer);
  }, [state, day, autoTravel]);

  // Undo, or an edit in another tab, can remove what a panel or the selection is about. The
  // panel then closes rather than leaving its empty space behind.
  const panel = panelHasSubject(state, openPanel) ? openPanel : null;
  const selectionGone = selectedId !== null && !state.events[selectedId];
  useEffect(() => {
    const ui = useUi.getState();
    if (openPanel && !panel) ui.openPanel(null);
    if (selectionGone) ui.select(null);
  }, [openPanel, panel, selectionGone]);

  const share = clampSplit(split, width);
  // Opening a menu moves nothing: the plan keeps its width and the map its size. Where there is
  // a map the menu is a card floating on the map's left ('card'). The Plan layout keeps a column
  // for it, which shows the day while nothing else is open ('column'). Where neither fits (a
  // phone, a narrow window) it covers the right edge ('over').
  const seat = seatFor(layout, width, share);
  const planBasis = layout === 'split' ? 'calc(var(--split) * 100%)' : undefined;
  const menu = panel !== null && <PanelHost state={state} panel={panel} />;

  return (
    // Clipped, not hidden: a hidden box can still be scrolled by the browser, to bring something
    // into view, and the page would then sit shifted with no way to scroll it back.
    <div className="flex h-dvh min-h-0 flex-col overflow-clip bg-canvas text-ink">
      <Header state={state} layout={layout} canSplit={width === 0 || width >= SPLIT_MIN_WIDTH} />
      <ChangesBar tripId={trip.id} />
      <LiveBar />
      <div
        ref={(el) => {
          sizeRef.current = el;
          container.current = el;
        }}
        className="relative flex min-h-0 flex-1"
        style={{ '--split': share } as CSSProperties}
      >
        {layout !== 'map' && (
          <div className="min-w-0" style={planBasis ? { flex: `0 0 ${planBasis}` } : { flex: '1 1 0' }}>
            <PlanPane state={state} showsMap={layout === 'split'} />
          </div>
        )}
        {seat === 'column' && (
          <div className="menu-column relative z-10 shrink-0 border-l border-rule-strong" style={{ width: COLUMN_WIDTH }}>
            {menu || (day && <PanelHost state={state} panel={{ kind: 'day', date: day }} resting />)}
          </div>
        )}
        {seat === 'over' && menu && (
          <div
            className={`absolute inset-y-0 right-0 z-30 w-full border-l border-rule-strong shadow-[var(--float-shadow)] sm:max-w-[400px] ${
              // Covering the map, it steps aside while a spot is picked there, and comes back after.
              picking ? 'hidden' : ''
            }`}
          >
            {menu}
          </div>
        )}
        {layout === 'split' && (
          <div
            className="split-handle no-print"
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize the plan and the map"
            aria-valuemin={25}
            aria-valuemax={80}
            aria-valuenow={Math.round(share * 100)}
            tabIndex={0}
            title="Drag to resize. Double-click to reset."
            {...handle}
          />
        )}
        {layout !== 'plan' && (
          <div className="map-side min-w-0 flex-1">
            <MapPane state={state} menu={seat === 'card' ? menu || null : null} floats={seat === 'card'} besidePlan={layout === 'split'} />
          </div>
        )}
      </div>
    </div>
  );
}
