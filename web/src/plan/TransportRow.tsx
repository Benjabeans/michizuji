/**
 * Transport in the plan: the block between two stops that says how the day gets from one to
 * the next (docs/plan.md §9). Every stretch of a day has one. Saved transport is a solid block
 * that holds its times and lists its walks and rides; a stretch with nothing saved shows the
 * fastest way found, faint and dashed, and follows the plan as it changes. Either opens the
 * transport panel, where other routes are.
 *
 * On the timeline (docs/plan.md §8) the same blocks take a compact form, `fit`: one line with
 * the route's chain and how long it takes, in a box as tall as the ride is long, with the
 * route to scale down its left edge. The rest is in the panel.
 */
import { useEffect, useRef } from 'react';
import { Check } from 'lucide-react';
import { MIN_FREE, dayOverflow, formatDuration, formatKm, formatTime, hopIssue, ownerKey, transportEnd, transportLength } from '@shared';
import type { Clock, DateStr, DayHop, DayLoose, HopIssue, HopOwner, RouteLeg } from '@shared';
import { boundsOfLines } from '../map/geometry.ts';
import type { MapLine } from '../map/types.ts';
import { Chain, LineBadge, Strip } from '../routes/Chain.tsx';
import { legLines } from '../routes/lines.ts';
import { chainOf, chainText, rideLabel, rideName } from '../routes/names.ts';
import type { ChainItem } from '../routes/names.ts';
import { travelNeed, useTravelFor } from '../routes/travel.ts';
import { keepRoute } from '../store/actions.ts';
import { useCanEdit } from '../store/live.ts';
import { useUi } from '../store/ui.ts';
import { heightFor } from './EventRow.tsx';
import { bookingLabel, clockText, costText } from './format.ts';

/** Opens the transport panel for a stretch and brings what is drawn for it into view on the map. */
export function openStretch(owner: HopOwner, date: DateStr, lines: readonly MapLine[]): void {
  const ui = useUi.getState();
  ui.setDay(date);
  ui.openPanel({ kind: 'transport', owner });
  const bounds = boundsOfLines(lines);
  if (bounds) ui.setMapFocus({ key: `${ownerKey(owner)}@${Date.now()}`, bounds });
}

function open(owner: HopOwner, date: DateStr, hop: Pick<DayHop, 'from' | 'to'> | null, legs: readonly RouteLeg[] | null): void {
  openStretch(owner, date, legs ? legLines(legs, null, {}, hop?.from) : hop ? [{ kind: 'link', coords: [hop.from, hop.to] }] : []);
}

/**
 * A stretch's block and its route on the map are lifted together: pointing at the block makes a
 * faint route stronger, and pointing at the route outlines the block. For a mouse only; a
 * finger that touches a block is pressing it.
 */
function useLift(owner: HopOwner) {
  const stretch = ownerKey(owner);
  const lifted = useUi((s) => s.liftStretch === stretch);
  const drop = () => {
    const ui = useUi.getState();
    if (ui.liftStretch === stretch) ui.setLiftStretch(null);
  };
  // A block taken away while it is pointed at never hears the pointer leave.
  const dropRef = useRef(drop);
  dropRef.current = drop;
  useEffect(() => () => dropRef.current(), [stretch]);
  return {
    'data-lift': lifted || undefined,
    onPointerEnter: (e: React.PointerEvent) => {
      if (e.pointerType === 'mouse') useUi.getState().setLiftStretch(stretch);
    },
    onPointerLeave: drop,
  };
}

/**
 * How much a compact transport block shows: 'line' is one line, 'tall' has room for a second,
 * 'slim' is too short for words and is the route's strip alone.
 */
export type TransportFit = 'slim' | 'line' | 'tall';

/** The route to scale, top to bottom: one piece for each walk and ride, as tall as its minutes. */
function Rail({ legs }: { legs: readonly RouteLeg[] | null }) {
  const items = legs ? chainOf(legs, true) : [];
  return (
    <span className="tg-rail" aria-hidden>
      {items.length === 0 ? (
        <i />
      ) : (
        items.map((item, i) => (
          <i key={i} data-walk={item.kind === 'walk' || undefined} style={{ flexGrow: Math.max(1, item.minutes), background: item.kind === 'ride' ? (item.color ?? 'var(--ink)') : undefined }} />
        ))
      )}
    </span>
  );
}

/** A route's chain with no room to spare: its rides alone, or "Walk" for one that is walked all the way. */
function ridesOf(legs: readonly RouteLeg[]): ChainItem[] {
  const chain = chainOf(legs);
  const rides = chain.filter((item) => item.kind === 'ride');
  return rides.length > 0 ? rides : chain.slice(0, 1);
}

/** A transport block in its compact form. `label` is everything it would say at full size: it is its name, and its tooltip. */
function Compact({
  fit,
  state,
  legs,
  title,
  length,
  warn,
  second,
  label,
  selected,
  loose,
  lift,
  onOpen,
}: {
  fit: TransportFit;
  state: 'kept' | 'own' | 'suggested';
  legs: readonly RouteLeg[] | null;
  /** What it is called when it is not named by its lines. */
  title: string;
  length: string;
  /** One word for what is wrong with it. */
  warn: string;
  /** The second line, shown where there is room. */
  second: string;
  label: string;
  selected: boolean;
  loose?: DayLoose['end'];
  lift?: ReturnType<typeof useLift>;
  onOpen: () => void;
}) {
  return (
    <div className="cal-tr" data-fit={fit} data-state={state} data-loose={loose} data-issue={warn ? '' : undefined} data-selected={selected || undefined} {...lift}>
      <button type="button" className="cal-tr-main" aria-pressed={selected} aria-label={label} title={label} onClick={onOpen}>
        {fit !== 'line' && <Rail legs={legs} />}
        <span className="tg-tr-body">
          <span className="tg-tr-line">
            {title || !legs ? <span className="cal-tr-title">{title || 'Your own way'}</span> : <Chain legs={legs} items={ridesOf(legs)} />}
            {warn && <span className="tg-tr-warn">{warn}</span>}
            {length && <span className="tg-tr-len">{length}</span>}
          </span>
          {fit === 'tall' && second && <span className="cal-meta">{second}</span>}
        </span>
      </button>
    </div>
  );
}

/** One word for what is wrong with saved transport, where there is no room for more. */
function issueWord(issue: HopIssue | null): string {
  return !issue ? '' : issue.kind === 'moved' ? 'Check' : issue.kind === 'early' ? 'Early' : 'Late';
}

/** What is wrong with saved transport, in a few words. */
export function issueText(issue: HopIssue, fromName: string): string {
  if (issue.kind === 'moved') return 'The plan has changed';
  return issue.kind === 'early' ? `Leaves ${formatDuration(issue.minutes)} before ${fromName} ends` : `Arrives ${formatDuration(issue.minutes)} late`;
}

/** The walks and rides of a kept route, one to a line. A walk of no length is left out. */
function Legs({ legs, clock }: { legs: readonly RouteLeg[]; clock: Clock }) {
  return (
    <span className="tr-legs">
      {legs.map((leg, i) => {
        const length = leg.end - leg.start;
        if (leg.mode === 'walk') {
          return length > 0 ? (
            <span key={i} className="tr-leg" data-walk>
              Walk {formatDuration(length)}
            </span>
          ) : null;
        }
        return (
          <span key={i} className="tr-leg" style={{ '--c': leg.color ?? 'var(--ink)' } as React.CSSProperties}>
            <LineBadge label={rideLabel(leg)} name={rideName(leg)} color={leg.color} />
            <span className="tr-leg-name">
              {leg.from && leg.to ? (
                <>
                  {leg.from}
                  <span aria-hidden> → </span>
                  <span className="sr-only"> to </span>
                  {leg.to}
                </>
              ) : (
                rideName(leg)
              )}
            </span>
            <span className="tr-leg-time">{clockText(leg.start, clock)}</span>
          </span>
        );
      })}
    </span>
  );
}

function Saved({ hop, date, clock, selected, fit }: { hop: DayHop; date: DateStr; clock: Clock; selected: boolean; fit?: TransportFit }) {
  const t = hop.transport!;
  const lift = useLift(hop.owner);
  const legs = t.route?.legs ?? null;
  const issue = hopIssue(hop);
  const length = transportLength(t);
  const end = transportEnd(t);
  const exact = t.start !== null && t.end !== null;
  const booking = bookingLabel(t.booking);
  const name = t.title || (legs ? chainText(legs) : 'Your own way');
  const where = `to ${hop.toName}`;
  const meta = [length !== null ? `${exact ? '' : 'About '}${formatDuration(length)} ${where}` : `To ${hop.toName}`];
  if (t.cost) meta.push(costText(t.cost));
  const fromStay = hop.stay === 'from' || hop.stay === 'both';
  const note = t.notes.split('\n')[0]?.trim() ?? '';
  const label = [
    `Transport ${where}: ${name}`,
    length !== null ? `${exact ? '' : 'about '}${formatDuration(length)}` : '',
    t.start !== null ? `${clockText(t.start, clock)}${end !== null ? ` to ${clockText(end, clock)}` : ''}` : '',
    fromStay ? `from ${hop.fromName}` : '',
    booking?.text ?? '',
    issue ? issueText(issue, hop.fromName) : '',
  ]
    .filter(Boolean)
    .join(', ');

  if (fit) {
    return (
      <Compact
        fit={fit}
        state={legs ? 'kept' : 'own'}
        legs={legs}
        title={t.title}
        length={length !== null ? `${exact ? '' : 'About '}${formatDuration(length)}` : ''}
        warn={issueWord(issue)}
        second={`${t.start !== null ? `${clockText(t.start, clock)}${end !== null ? ` to ${clockText(end, clock)}` : ''}, ` : ''}${where}`}
        label={label}
        selected={selected}
        lift={lift}
        onOpen={() => open(hop.owner, date, hop, legs)}
      />
    );
  }

  return (
    <div className="cal-tr" data-state={legs ? 'kept' : 'own'} data-issue={issue ? '' : undefined} data-selected={selected || undefined} style={{ minHeight: heightFor(length) }} {...lift}>
      <button type="button" className="cal-tr-main" aria-pressed={selected} aria-label={label} onClick={() => open(hop.owner, date, hop, legs)}>
        <span className="cal-time">
          {t.start !== null && (
            <>
              {formatTime(t.start, clock)}
              {end !== null && (
                <small>
                  {formatTime(end, clock)}
                  {dayOverflow(end) > 0 && <sup>+{dayOverflow(end)}</sup>}
                </small>
              )}
            </>
          )}
        </span>
        <span className="cal-body">
          {(t.title || !legs) && <span className="cal-tr-title">{t.title || 'Your own way'}</span>}
          {legs && <Chain legs={legs} />}
          <span className="cal-meta">
            {meta.join(', ')}
            {fromStay ? `. From ${hop.fromName}` : ''}
          </span>
          {legs && <Strip legs={legs} />}
          {legs && <Legs legs={legs} clock={clock} />}
          {note && <span className="cal-meta line-clamp-1">{note}</span>}
          {issue && (
            <span className="tag" data-kind="warning">
              {issueText(issue, hop.fromName)}
            </span>
          )}
          {booking && (
            <span className="tag" data-kind={booking.kind === 'outline' ? undefined : booking.kind}>
              {booking.text}
              {booking.kind === 'solid' && <Check aria-hidden strokeWidth={3} />}
            </span>
          )}
        </span>
      </button>
    </div>
  );
}

/** A stretch with nothing saved, and nothing looked up for it: one slim row that opens the panel. */
function Bare({ hop, date, selected, fit, children }: { hop: DayHop; date: DateStr; selected: boolean; fit?: TransportFit; children: string }) {
  const lift = useLift(hop.owner);
  return (
    <button
      type="button"
      className="cal-gap cal-tr-bare"
      data-travel
      data-fit={fit}
      data-selected={selected || undefined}
      aria-pressed={selected}
      title={fit ? children : undefined}
      onClick={() => open(hop.owner, date, hop, null)}
      {...lift}
    >
      {children}
    </button>
  );
}

function Suggested({ hop, date, tz, clock, selected, fit }: { hop: DayHop; date: DateStr; tz: string; clock: Clock; selected: boolean; fit?: TransportFit }) {
  const lift = useLift(hop.owner);
  // Keeping the route changes the trip: not on a shared trip that may only be looked at.
  const canEdit = useCanEdit();
  const need = travelNeed(hop, date, tz);
  const view = useTravelFor(need?.key ?? null);
  const where = `to ${hop.toName}`;
  if (!need || view.state === 'idle') return null;
  if (view.state === 'waiting') {
    return (
      <Bare hop={hop} date={date} selected={selected} fit={fit}>
        {`Finding the way ${where} …`}
      </Bare>
    );
  }
  if (view.state !== 'found') {
    return (
      <Bare hop={hop} date={date} selected={selected} fit={fit}>
        {`${formatKm(hop.km)} ${where}${view.state === 'none' ? ', no route found' : ', route not looked up yet'}`}
      </Bare>
    );
  }

  const { travel } = view;
  const length = travel.end - travel.start;
  // Timed to arrive when its stop starts: does it have to leave before the stop before is over?
  // Leaving when the stop before ends: does it get there before the next one starts?
  const late = !need.rough && !need.query.arriveBy && hop.arriveBy !== null ? travel.end - hop.arriveBy : 0;
  const early = !need.rough && need.query.arriveBy && hop.leaveAt !== null ? hop.leaveAt - travel.start : 0;
  const warning = late > 0 ? `Arrives ${formatDuration(late)} late` : early > 0 ? `Leaves ${formatDuration(early)} before ${hop.fromName} ends` : '';
  const times = need.rough ? '' : `, ${clockText(travel.start, clock)} to ${clockText(travel.end, clock)}`;
  const fromStay = hop.stay === 'from' || hop.stay === 'both';
  const keep = () =>
    keepRoute(hop.owner, {
      start: travel.start,
      end: travel.end,
      legs: travel.legs,
      date,
      from: { lat: hop.from[1], lng: hop.from[0] },
      to: { lat: hop.to[1], lng: hop.to[0] },
      keep: true,
    });
  const label = `Transport ${where}, suggested: ${chainText(travel.legs)}, ${need.rough ? 'about ' : ''}${formatDuration(length)}${times}${fromStay ? `, from ${hop.fromName}` : ''}${warning ? `. ${warning}` : ''}`;

  if (fit) {
    return (
      <Compact
        fit={fit}
        state="suggested"
        legs={travel.legs}
        title=""
        length={`${need.rough ? 'About ' : ''}${formatDuration(length)}`}
        warn={late > 0 ? 'Late' : early > 0 ? 'Early' : ''}
        second={`${need.rough ? '' : `${clockText(travel.start, clock)} to ${clockText(travel.end, clock)}, `}${where}`}
        label={label}
        selected={selected}
        lift={lift}
        onOpen={() => open(hop.owner, date, hop, travel.legs)}
      />
    );
  }

  return (
    <div className="cal-tr" data-state="suggested" data-issue={warning ? '' : undefined} data-selected={selected || undefined} style={{ minHeight: heightFor(length) }} {...lift}>
      <button type="button" className="cal-tr-main" aria-pressed={selected} aria-label={label} onClick={() => open(hop.owner, date, hop, travel.legs)}>
        <span className="cal-time">
          {!need.rough && (
            <>
              {formatTime(travel.start, clock)}
              <small>
                {formatTime(travel.end, clock)}
                {dayOverflow(travel.end) > 0 && <sup>+{dayOverflow(travel.end)}</sup>}
              </small>
            </>
          )}
        </span>
        <span className="cal-body">
          <Chain legs={travel.legs} />
          <span className="cal-meta">
            {need.rough ? 'About ' : ''}
            {formatDuration(length)} {where}
            {fromStay ? `. From ${hop.fromName}` : ''}
          </span>
          <Strip legs={travel.legs} />
          {warning && (
            <span className="tag" data-kind="warning">
              {warning}
            </span>
          )}
        </span>
      </button>
      {!need.rough && canEdit && (
        <button type="button" className="cal-tr-keep tap" aria-label={`Keep this route ${where}`} title="Keep this route: it stays until its stop is moved" onClick={keep}>
          <Check className="size-3.5" aria-hidden />
        </button>
      )}
    </div>
  );
}

/**
 * The transport of one stretch. `auto` is whether the way between stops is looked up without
 * being asked; with that off, a stretch with nothing saved is one slim row.
 */
export function TransportRow({
  hop,
  date,
  tz,
  clock,
  auto,
  selected,
  dragging,
  fit,
}: {
  hop: DayHop;
  date: DateStr;
  tz: string;
  clock: Clock;
  auto: boolean;
  selected: boolean;
  dragging: boolean;
  /** On the timeline: the compact form, in the box it is given. */
  fit?: TransportFit;
}) {
  if (hop.transport) return <Saved hop={hop} date={date} clock={clock} selected={selected} fit={fit} />;
  // Not while something is being dragged: the list should hold still under the pointer.
  if (dragging) return null;
  if (auto) return <Suggested hop={hop} date={date} tz={tz} clock={clock} selected={selected} fit={fit} />;
  return (
    <Bare hop={hop} date={date} selected={selected} fit={fit}>
      {`${formatKm(hop.km)} to ${hop.toName}`}
    </Bare>
  );
}

/** Saved transport that is not between two stops: it shows where it was put, and says what it is missing. */
export function LooseRow({ loose, date, clock, selected, fit }: { loose: DayLoose; date: DateStr; clock: Clock; selected: boolean; fit?: TransportFit }) {
  const t = loose.transport;
  const length = transportLength(t);
  const end = transportEnd(t);
  const name = t.title || (t.route ? chainText(t.route.legs) : 'Your own way');
  const where = loose.end === 'arrive' ? `Arriving at ${loose.name}` : loose.end === 'leave' ? `Leaving ${loose.name}` : 'Not between two stops';
  const meta = [where];
  if (length !== null) meta.push(formatDuration(length));
  if (t.cost) meta.push(costText(t.cost));
  if (fit) {
    return (
      <Compact
        fit={fit}
        state="own"
        legs={null}
        title={name}
        length={length !== null ? formatDuration(length) : ''}
        warn=""
        second={where}
        label={`Transport: ${name}. ${meta.join(', ')}`}
        selected={selected}
        loose={loose.end}
        onOpen={() => open(loose.owner, date, null, null)}
      />
    );
  }
  return (
    <div className="cal-tr" data-state="own" data-loose={loose.end} data-selected={selected || undefined} style={{ minHeight: heightFor(length) }}>
      <button type="button" className="cal-tr-main" aria-pressed={selected} aria-label={`Transport: ${name}. ${meta.join(', ')}`} onClick={() => open(loose.owner, date, null, null)}>
        <span className="cal-time">
          {t.start !== null && (
            <>
              {formatTime(t.start, clock)}
              {end !== null && <small>{formatTime(end, clock)}</small>}
            </>
          )}
        </span>
        <span className="cal-body">
          <span className="cal-tr-title">{name}</span>
          <span className="cal-meta">{meta.join(', ')}</span>
        </span>
      </button>
    </div>
  );
}

/**
 * Free time after a fixed event. The transport of the stretch that starts there comes out of
 * it, since that time isn't free: what is saved for it, or else the way found. A way found to
 * arrive when the next stop starts leaves the time before it sets off; one that sets off when
 * this event ends leaves the time after it gets in.
 */
export function FreeRow({ minutes, hop, date, tz, auto }: { minutes: number; hop: DayHop | null; date: DateStr; tz: string; auto: boolean }) {
  const saved = hop?.transport ?? null;
  const need = hop && !saved && auto ? travelNeed(hop, date, tz) : null;
  const view = useTravelFor(need?.key ?? null);
  let left = minutes;
  if (saved) left = minutes - (transportLength(saved) ?? 0);
  else if (hop && need && view.state === 'found' && !need.rough && hop.leaveAt !== null) {
    left = need.query.arriveBy ? Math.min(minutes, view.travel.start - hop.leaveAt) : minutes - (view.travel.end - hop.leaveAt);
  }
  if (left < MIN_FREE) return null;
  return <div className="cal-gap">{formatDuration(left)} free</div>;
}
