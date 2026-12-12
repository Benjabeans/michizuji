/**
 * The menu for the transport of one stretch of a day: how the plan gets from one stop to the
 * next (docs/plan.md §9). It is laid out as the event menu is: a title block (the day, the two
 * stops, stamps saying what it is now), then sub-blocks on a sunken body. Route says how the
 * stretch is covered and holds the ways to change it: the routes the timetables offer, with
 * their steps and the schedule behind each ride, a walk, or anything typed by hand. Booking
 * beside Cost, and Notes, belong to transport that is saved.
 *
 * Every change applies at once through the store's actions; there is no Save.
 */
import { useId, useState } from 'react';
import { buildDay, formatDuration, formatTime, hopIssue, hopOf, openEnd, ownerKey, sameOwner, transportEnd, transportLength, transportOf } from '@shared';
import type { Clock, DateStr, DayHop, DayLoose, HopOwner, RouteLeg, Transport, TripState } from '@shared';
import { longDay } from '../plan/format.ts';
import { issueText } from '../plan/TransportRow.tsx';
import { travelNeed, useTravelFor } from '../routes/travel.ts';
import { clearTransport, patchTransport } from '../store/actions.ts';
import { useCanEdit } from '../store/live.ts';
import { useUi } from '../store/ui.ts';
import { Capsule, Notice, Segmented, SheetFrame, Stamp } from '../ui/index.ts';
import { BookingFace, BookingRows, CostFace, CostRows, noBooking } from './event/BookingSection.tsx';
import type { BookingEdits } from './event/BookingSection.tsx';
import { ReadRows } from './event/bits.tsx';
import { SubBlock, SubPair, type Sub } from './event/SubBlock.tsx';
import { NotesFace, NotesField, NothingFace, RouteFace } from './transport/Faces.tsx';
import { Finder, googleDirections } from './transport/Finder.tsx';
import { ROUTE, isOpenIn, nothingText, savedWay, suggestedWay, toggledIn } from './transport/menu.ts';
import { OwnForm } from './transport/OwnForm.tsx';
import { Steps } from './transport/Steps.tsx';
import './event/menu.css';
import './transport/transport.css';

type Mode = 'transit' | 'walk' | 'own';

/** What transport with no stretch under it is: which end of the day, and the stop there. */
type Loose = Pick<DayLoose, 'end' | 'name'>;

export function TransportPanel({ state, owner, onClose }: { state: TripState; owner: HopOwner; onClose: () => void }) {
  const found = hopOf(state, owner);
  const transport = transportOf(state, owner);
  const date = owner.kind === 'day' ? owner.date : state.events[owner.id]?.date;
  // With no stretch under it: an end of the day that lies outside the plan (the flight in or
  // home), with or without anything saved yet; or saved transport left with nowhere to run.
  const end = found ? null : openEnd(state, owner);
  if (!date || (!found && !transport && !end)) return null;
  const loose: Loose | null = found ? null : (end ?? buildDay(state, date).loose.find((l) => sameOwner(l.owner, owner)) ?? null);
  // Keyed by stretch, so drafts, the search and what is open start fresh for each one.
  return <TransportSheet key={ownerKey(owner)} state={state} owner={owner} date={date} hop={found?.hop ?? null} loose={loose} transport={transport} onClose={onClose} />;
}

function TransportSheet({
  state,
  owner,
  date,
  hop,
  loose,
  transport,
  onClose,
}: {
  state: TripState;
  owner: HopOwner;
  date: string;
  hop: DayHop | null;
  loose: Loose | null;
  transport: Transport | null;
  onClose: () => void;
}) {
  const uid = useId();
  // On a trip that may only be looked at: what is saved or found to read, with no search and nothing to keep.
  const canEdit = useCanEdit();
  const clock = useUi((s) => s.clock);
  const auto = useUi((s) => s.autoTravel);
  const openIds = useUi((s) => s.menuOpen);
  const walked = transport?.route?.legs.every((leg) => leg.mode === 'walk') ?? false;
  const [mode, setMode] = useState<Mode>(transport?.kind === 'own' || !hop ? 'own' : walked ? 'walk' : 'transit');
  const issue = hop ? hopIssue(hop) : null;
  // A kept route is listed among the routes while it still runs between the two stops.
  const kept = transport?.kind === 'route' && hop?.fits ? transport : null;
  // With nothing saved, the way the plan shows for the stretch: the one found without being asked.
  const need = hop && !transport && auto ? travelNeed(hop, date, state.trip.tz) : null;
  const view = useTravelFor(need?.key ?? null);

  const isOpen = (id: string) => isOpenIn(openIds, id);
  const routeOpen = isOpen(ROUTE);
  // The routes are looked up once Route has been open, so a menu that opens with it shut asks
  // the route service nothing.
  const [looked, setLooked] = useState(routeOpen);
  if (routeOpen && !looked) setLooked(true);

  const toggle = (sub: Sub) => {
    const opening = !isOpen(sub.id);
    useUi.getState().setPrefs({ menuOpen: toggledIn(openIds, sub.id) });
    // "+ Cost" is pressed to fill it in: start in its first field.
    if (opening && sub.empty) {
      requestAnimationFrame(() => document.getElementById(`${uid}-${sub.id}`)?.querySelector<HTMLElement>('input, textarea, button, [role="combobox"]')?.focus({ preventScroll: true }));
    }
  };

  const title = hop ? (
    <>
      {hop.fromName} <span aria-hidden>→</span>
      <span className="sr-only"> to </span> {hop.toName}
    </>
  ) : (
    transport?.title || (loose?.end === 'arrive' ? `Arriving at ${loose.name}` : loose?.end === 'leave' ? `Leaving ${loose.name}` : 'Transport')
  );
  const stamps = [
    !transport && hop && (
      <Stamp key="suggested" kind="tentative">
        Suggested
      </Stamp>
    ),
    transport?.kind === 'route' && (
      <Stamp key="kept" kind="solid">
        Kept
      </Stamp>
    ),
    transport?.kind === 'own' && <Stamp key="own">Your own</Stamp>,
    issue && (
      <Stamp key="issue" kind="warning">
        {issue.kind === 'moved' ? 'Plan changed' : issue.kind === 'early' ? 'Leaves early' : 'Arrives late'}
      </Stamp>
    ),
  ].filter(Boolean);

  const route: Sub = {
    id: ROUTE,
    label: 'Route',
    // At an end of the day with nothing typed yet, there is nothing to say: "+ Route".
    empty: !hop && !transport,
    face: transport ? (
      <RouteFace way={savedWay(transport)} clock={clock} />
    ) : hop && need && view.state === 'found' ? (
      <RouteFace way={suggestedWay(view.travel, { rough: need.rough, arriveBy: need.query.arriveBy }, hop.arriveBy, hop.leaveAt)} clock={clock} />
    ) : (
      hop && <NothingFace km={hop.km} text={nothingText(auto, view.state)} />
    ),
    body: !canEdit ? (
      <ReadWay hop={hop} transport={transport} found={need && view.state === 'found' ? view.travel.legs : null} date={date} tz={state.trip.tz} clock={clock} />
    ) : (
      <>
        {hop && (
          <div className="pt-2">
            <Segmented<Mode>
              label="How to get there"
              className="flex w-full [&>*]:flex-1"
              options={[
                { value: 'transit', label: 'Public transport' },
                { value: 'walk', label: 'Walk' },
                { value: 'own', label: 'Your own' },
              ]}
              value={mode}
              onChange={setMode}
            />
          </div>
        )}
        {hop && mode !== 'own' ? (
          // Keyed by the two spots and the mode, so moving a place or switching to walking starts the search over.
          looked && (
            <Finder
              key={`${mode}|${hop.from.join()}|${hop.to.join()}|${date}`}
              owner={owner}
              hop={hop}
              date={date}
              tz={state.trip.tz}
              clock={clock}
              kept={kept}
              onFoot={mode === 'walk'}
              visible={routeOpen}
            />
          )
        ) : (
          <OwnForm owner={owner} transport={transport} uid={uid} />
        )}
      </>
    ),
  };

  const saved = transport ? savedSubs(state, owner, transport, uid, isOpen('tr-notes')) : null;
  const openInPair = saved?.pair.find((s) => isOpen(s.id))?.id ?? null;
  /** A sub-block with nothing set offers to fill it in, so only those who can change the trip see it. */
  const shown = (...subs: Sub[]) => subs.filter((sub) => canEdit || !sub.empty);

  return (
    <SheetFrame
      kind="Transport"
      head={(titleId) => (
        <div className="menu-head">
          <p className="menu-crumb">{longDay(date)}</p>
          <h3 id={titleId} className="menu-title">
            {title}
          </h3>
          {stamps.length > 0 && <p className="menu-stamps">{stamps}</p>}
        </div>
      )}
      flush
      onClose={onClose}
      // Keeps the close button's phone-sized hit area from reaching past the panel's edge. Clipped,
      // not hidden, so nothing can scroll the menu's frame out of place.
      className="overflow-clip"
      actions={
        transport &&
        canEdit && (
          <Capsule variant="danger" onClick={() => clearTransport(owner)}>
            {hop && auto ? 'Back to suggested' : 'Remove'}
          </Capsule>
        )
      }
    >
      <div className="menu-body tp-menu">
        {hop && issue && (
          <Notice tone="warn" title={issueText(issue, hop.fromName)}>
            {!canEdit
              ? undefined
              : issue.kind === 'moved'
                ? 'A stop on one side of this route was moved, added or taken away since it was kept, so it no longer runs between these two. Pick a route again below, or go back to the suggested one.'
                : 'This transport keeps its times while the plan moves around it. Pick another below, or change the stops on either side.'}
          </Notice>
        )}
        {!canEdit && !hop && !transport && <p className="menu-lead">Nothing is saved for this yet.</p>}
        {canEdit && !hop && (loose?.end === 'arrive' || loose?.end === 'leave') && (
          <p className="menu-lead">
            {loose.end === 'arrive' ? `How the day gets to ${loose.name} from outside the plan: a flight in, a train from home.` : `How the day leaves ${loose.name} for somewhere outside the plan: a flight home.`} Its other end
            is not a stop, so there are no routes to look up. Type what it is.
          </p>
        )}
        {!hop && loose?.end !== 'arrive' && loose?.end !== 'leave' && (
          <Notice tone="warn" title="This transport is not between two stops">
            {canEdit
              ? 'The stop it goes to has no place on the map any more, or the day has no stops. It is kept so nothing typed is lost: put the stop back on the map, or remove this.'
              : 'The stop it goes to has no place on the map any more, or the day has no stops.'}
          </Notice>
        )}
        {shown(route).map((sub) => (
          <SubBlock key={sub.id} sub={sub} open={routeOpen} uid={uid} onToggle={() => toggle(sub)} />
        ))}
        {saved && <SubPair subs={shown(...saved.pair)} open={openInPair} uid={uid} onToggle={(id) => toggle(saved.pair.find((s) => s.id === id)!)} />}
        {saved &&
          shown(saved.notes).map((sub) => <SubBlock key={sub.id} sub={sub} open={isOpen(sub.id)} uid={uid} onToggle={() => toggle(sub)} />)}
      </div>
    </SheetFrame>
  );
}

/** What belongs to transport that is saved: its booking beside its cost, as tiles, and notes. */
function savedSubs(state: TripState, owner: HopOwner, transport: Transport, uid: string, notesOpen: boolean): { pair: [Sub, Sub]; notes: Sub } {
  const edits: BookingEdits = {
    booking: (patch, field) => patchTransport(owner, { booking: { ...transport.booking, ...patch } }, field ? `booking.${field}` : undefined),
    cost: (cost) => patchTransport(owner, { cost }),
  };
  return {
    pair: [
      {
        id: 'tr-booking',
        label: 'Booking',
        empty: noBooking(transport.booking),
        face: <BookingFace booking={transport.booking} />,
        body: <BookingRows state={state} booking={transport.booking} edits={edits} uid={uid} last />,
      },
      {
        id: 'tr-cost',
        label: 'Cost',
        empty: transport.cost === null,
        face: <CostFace cost={transport.cost} />,
        body: <CostRows cost={transport.cost} edits={edits} tripCurrency={state.trip.currency} id={`${uid}-amount`} split />,
      },
    ],
    notes: {
      id: 'tr-notes',
      label: 'Notes',
      empty: transport.notes.trim() === '',
      face: <NotesFace notes={transport.notes} />,
      body: <NotesField notes={transport.notes} open={notesOpen} onChange={(text) => patchTransport(owner, { notes: text }, 'notes')} />,
    },
  };
}

/**
 * How a stretch is covered, to read on a trip that may only be looked at: what was typed for
 * it, or the steps of the route kept or found, and the way in Google Maps.
 */
function ReadWay({
  hop,
  transport,
  found,
  date,
  tz,
  clock,
}: {
  hop: DayHop | null;
  transport: Transport | null;
  /** The way found for a stretch with nothing saved. */
  found: RouteLeg[] | null;
  date: DateStr;
  tz: string;
  clock: Clock;
}) {
  const legs = transport ? (transport.route?.legs ?? null) : found;
  const length = transport ? transportLength(transport) : null;
  const end = transport ? transportEnd(transport) : null;
  return (
    <div className="mt-2">
      {transport && !legs && (
        <ReadRows
          rows={[
            ['What', transport.title || 'Your own way'],
            ['Leaves', transport.start !== null && formatTime(transport.start, clock)],
            ['Arrives', transport.start !== null && end !== null && formatTime(end, clock)],
            ['Takes', length !== null && `${transport.end === null ? 'About ' : ''}${formatDuration(length)}`],
          ]}
        />
      )}
      {legs && (
        <Steps
          route={{ legs, detail: legs.map(() => null) }}
          toName={hop?.toName ?? ''}
          date={date}
          tz={tz}
          clock={clock}
          timetabled={transport ? transport.route?.source === 'transitous' : true}
        />
      )}
      {hop && (
        <p className="mt-2">
          <a className="link" href={googleDirections({ lat: hop.from[1], lng: hop.from[0] }, { lat: hop.to[1], lng: hop.to[0] }, false)} target="_blank" rel="noopener">
            Open in Google Maps
          </a>
        </p>
      )}
    </div>
  );
}
