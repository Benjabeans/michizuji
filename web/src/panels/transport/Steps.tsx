/**
 * The steps of a route, one walk or ride to a line, with the timetable behind each ride: the
 * stations it passes, the other trains between the same two stations (pick one and the rest
 * of the route is moved to fit), and the train's whole run.
 *
 * The timetable is asked only when one of those is opened.
 */
import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { decodePath, formatDuration } from '@shared';
import type { Clock, DateStr, Minutes, RouteLeg } from '@shared';
import { clockText } from '../../plan/format.ts';
import { LineBadge } from '../../routes/Chain.tsx';
import { rideLabel, rideName } from '../../routes/names.ts';
import { timetable } from '../../routes/providers.ts';
import type { Stepped } from '../../routes/swap.ts';
import type { StopRef, Train } from '../../routes/timetable.ts';
import { NIGHT_END, RouteError } from '../../routes/types.ts';
import type { LegDetail, StopTime } from '../../routes/types.ts';
import { TextButton } from '../../ui/index.ts';

type Load<T> = { state: 'idle' } | { state: 'loading' } | { state: 'done'; value: T } | { state: 'error'; message: string };

const failure = (err: unknown): string => (err instanceof RouteError ? err.message : 'The timetable could not be read. Try again.');

/** A change with less than this to spare is worth a warning. */
const TIGHT_MIN = 2;

/** How a route gets from the ride before to this one: where, how long on foot, and what is left over. */
function changeBefore(legs: readonly RouteLeg[], index: number): { at: string; walk: number; spare: number } | null {
  let prev = index - 1;
  let walk = 0;
  while (prev >= 0 && legs[prev]!.mode === 'walk') {
    walk += legs[prev]!.end - legs[prev]!.start;
    prev -= 1;
  }
  if (prev < 0) return null;
  const leg = legs[index]!;
  return { at: leg.from || legs[prev]!.to, walk, spare: leg.start - legs[prev]!.end - walk };
}

/**
 * One end of a ride for asking the timetable: where its stop is, or failing that where its
 * path starts or ends. By position and not by the stop's id, since an id reaches only one
 * operator's trains and the other trains between two stations may be another operator's.
 */
function endRef(stop: StopTime | undefined, leg: RouteLeg, which: 'from' | 'to'): StopRef | null {
  if (stop) return { lat: stop.lat, lng: stop.lng };
  const path = decodePath(leg.path);
  const point = which === 'from' ? path[0] : path.at(-1);
  return point ? { lat: point[0], lng: point[1] } : null;
}

/** "Every 5 min" from a list of departures, or '' when they say nothing regular. */
export function frequencyText(starts: readonly Minutes[]): string {
  if (starts.length < 3) return '';
  const gaps = starts
    .slice(1)
    .map((s, i) => s - starts[i]!)
    .filter((g) => g > 0)
    .sort((a, b) => a - b);
  const mid = gaps[Math.floor(gaps.length / 2)];
  return mid === undefined || mid > 90 ? '' : `About every ${formatDuration(mid)}`;
}

function StopList({ stops, clock, from, to }: { stops: readonly StopTime[]; clock: Clock; from?: number; to?: number }) {
  return (
    <ol className="tp-stops">
      {stops.map((stop, i) => {
        const at = stop.depart ?? stop.arrive;
        const off = (from !== undefined && i < from) || (to !== undefined && i > to);
        return (
          <li key={i} data-off={off || undefined} data-end={i === from || i === to || undefined}>
            <span className="tp-at">{at !== null ? clockText(at, clock) : ''}</span>
            <span className="tp-what">{stop.name || 'Stop'}</span>
          </li>
        );
      })}
    </ol>
  );
}

function Ride({
  leg,
  detail,
  index,
  legs,
  date,
  tz,
  clock,
  timetabled,
  onSwap,
}: {
  leg: RouteLeg;
  detail: LegDetail | null;
  index: number;
  legs: readonly RouteLeg[];
  date: DateStr;
  tz: string;
  clock: Clock;
  timetabled: boolean;
  onSwap?: (index: number, train: Train) => void;
}) {
  const [open, setOpen] = useState<'stops' | 'trains' | 'run' | null>(null);
  const [trains, setTrains] = useState<Load<Train[]>>({ state: 'idle' });
  const [run, setRun] = useState<Load<{ stops: StopTime[] } | null>>({ state: 'idle' });
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  const from = endRef(detail?.from, leg, 'from');
  const to = endRef(detail?.to, leg, 'to');
  const change = changeBefore(legs, index);

  const loadTrains = (time: Minutes, arriveBy: boolean) => {
    if (!from || !to) return setTrains({ state: 'error', message: 'This ride has no stations to look up.' });
    request.current?.abort();
    const mine = new AbortController();
    request.current = mine;
    setTrains({ state: 'loading' });
    timetable.trainsBetween({ from, to, date, time: Math.min(NIGHT_END - 1, Math.max(0, time)), arriveBy, tz }, mine.signal).then(
      (value) => !mine.signal.aborted && setTrains({ state: 'done', value }),
      (err: unknown) => !mine.signal.aborted && setTrains({ state: 'error', message: failure(err) }),
    );
  };
  const list = trains.state === 'done' ? trains.value : [];
  /** This ride among the trains listed: the one that leaves when it does. */
  const mine = list.find((t) => t.leg.start === leg.start && t.leg.end === leg.end) ?? list.find((t) => t.leg.start === leg.start);
  const known = detail ?? mine?.detail ?? null;

  const toggle = (what: 'stops' | 'trains' | 'run') => {
    const next = open === what ? null : what;
    setOpen(next);
    if (!next) return;
    // The stations passed and the run's name come with the route when it was just found; a
    // kept route has only its legs, so its train is looked up among those that run then.
    if ((next === 'trains' || !detail) && trains.state === 'idle') loadTrains(leg.start - 10, false);
    if (next === 'run' && detail?.tripId) loadRun(detail.tripId);
  };

  const loadRun = (tripId: string) => {
    if (run.state === 'loading' || run.state === 'done') return;
    setRun({ state: 'loading' });
    timetable.trainRun(tripId, { date, tz }).then(
      (value) => setRun({ state: 'done', value }),
      (err: unknown) => setRun({ state: 'error', message: failure(err) }),
    );
  };
  // A kept route's run is known only once its train has been found in the timetable.
  useEffect(() => {
    if (open === 'run' && !detail && mine?.detail.tripId) loadRun(mine.detail.tripId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, detail, mine?.detail.tripId]);

  const runStops = run.state === 'done' && run.value ? run.value.stops : [];
  const boardAt = runStops.findIndex((s) => (known?.from.stopId && s.stopId === known.from.stopId) || s.depart === leg.start);
  const leaveAt = runStops.findIndex((s, i) => i > boardAt && ((known?.to.stopId && s.stopId === known.to.stopId) || s.arrive === leg.end));
  const waiting = trains.state === 'loading' || (trains.state === 'idle' && !detail);

  return (
    <li className="tp-step" style={{ '--c': leg.color ?? 'var(--ink)' } as CSSProperties}>
      <span className="tp-at">{clockText(leg.start, clock)}</span>
      <div className="tp-what">
        {change && (
          <p className="tp-change">
            Change at {change.at || 'the station'}: {change.walk > 0 ? `${formatDuration(change.walk)} on foot, ` : ''}
            {change.spare > 0 ? `${formatDuration(change.spare)} to spare` : 'nothing to spare'}
            {change.spare < TIGHT_MIN && (
              <span className="tag ml-1.5" data-kind="warning">
                Tight
              </span>
            )}
          </p>
        )}
        <p>
          {/* The name follows in full, so the badge is not read out as well. */}
          <span aria-hidden>
            <LineBadge label={rideLabel(leg)} name={rideName(leg)} color={leg.color} />
          </span>{' '}
          <span className="font-medium">{rideName(leg)}</span>
          {leg.toward && <span className="text-text-2"> towards {leg.toward}</span>}
        </p>
        <p className="tp-sub">
          {leg.from || 'Start'} to {leg.to || 'the end'}, arrives {clockText(leg.end, clock)}
          {leg.operator && !leg.line ? `, ${leg.operator}` : ''}
        </p>
        {timetabled && (
          <p className="tp-more">
            <TextButton aria-expanded={open === 'stops'} onClick={() => toggle('stops')}>
              {leg.stops > 0 ? `${leg.stops} ${leg.stops === 1 ? 'stop' : 'stops'} between` : 'No stops between'}
            </TextButton>
            <TextButton aria-expanded={open === 'trains'} onClick={() => toggle('trains')}>
              Other trains
            </TextButton>
            <TextButton aria-expanded={open === 'run'} onClick={() => toggle('run')}>
              Whole run
            </TextButton>
          </p>
        )}

        {open === 'stops' &&
          (known ? (
            known.between.length > 0 ? (
              <StopList stops={known.between} clock={clock} />
            ) : (
              <p className="tp-note">It runs from {leg.from || 'one'} to {leg.to || 'the other'} without stopping.</p>
            )
          ) : waiting ? (
            <p className="tp-note" role="status">
              Reading the timetable …
            </p>
          ) : (
            <p className="tp-note">{trains.state === 'error' ? trains.message : 'This train is not in the timetable for that day any more.'}</p>
          ))}

        {open === 'trains' && (
          <div className="tp-box" aria-live="polite">
            {trains.state === 'loading' && (
              <p className="tp-note" role="status">
                Reading the timetable …
              </p>
            )}
            {trains.state === 'error' && <p className="tp-note">{trains.message}</p>}
            {trains.state === 'done' && list.length === 0 && <p className="tp-note">No direct trains were found between these two stations around then.</p>}
            {list.length > 0 && (
              <>
                <p className="tp-box-head">
                  <span className="font-semibold">
                    {leg.from || 'Start'} to {leg.to || 'the end'}
                  </span>
                  <span className="text-text-2">{frequencyText(list.map((t) => t.leg.start))}</span>
                </p>
                <ul>
                  {list.map((train, i) => {
                    const on = train === mine;
                    return (
                      <li key={i}>
                        <button
                          type="button"
                          className="tp-train tap"
                          aria-pressed={on}
                          disabled={!onSwap && !on}
                          aria-label={`${clockText(train.leg.start, clock)} to ${clockText(train.leg.end, clock)}, ${formatDuration(train.leg.end - train.leg.start)}, ${rideName(train.leg)}${on ? ', the one in this route' : ''}`}
                          onClick={() => !on && onSwap?.(index, train)}
                        >
                          <span className="tp-dot" aria-hidden />
                          <span className="tp-when">
                            {clockText(train.leg.start, clock)} <span aria-hidden>→</span> {clockText(train.leg.end, clock)}
                          </span>
                          <span className="tp-train-name">
                            {formatDuration(train.leg.end - train.leg.start)}
                            {rideName(train.leg) !== rideName(leg) ? `, ${rideName(train.leg)}` : ''}
                            {train.leg.toward && train.leg.toward !== leg.toward ? `, towards ${train.leg.toward}` : ''}
                          </span>
                          {on && <span className="tag">This one</span>}
                        </button>
                      </li>
                    );
                  })}
                </ul>
                <p className="tp-more px-2 py-1.5">
                  <TextButton onClick={() => loadTrains(list[0]!.leg.end - 1, true)}>Earlier</TextButton>
                  <TextButton onClick={() => loadTrains(list.at(-1)!.leg.start + 1, false)}>Later</TextButton>
                  {onSwap && <span className="ml-auto text-text-2">Pick one to take it instead.</span>}
                </p>
              </>
            )}
          </div>
        )}

        {open === 'run' &&
          (run.state === 'done' && run.value ? (
            <StopList stops={runStops} clock={clock} from={boardAt >= 0 ? boardAt : undefined} to={leaveAt >= 0 ? leaveAt : undefined} />
          ) : run.state === 'error' ? (
            <p className="tp-note">{run.message}</p>
          ) : run.state === 'done' || (known && !known.tripId) || (!known && !waiting) ? (
            <p className="tp-note">The timetable doesn't say where else this train runs.</p>
          ) : (
            <p className="tp-note" role="status">
              Reading the timetable …
            </p>
          ))}
      </div>
    </li>
  );
}

export function Steps({
  route,
  toName,
  date,
  tz,
  clock,
  timetabled,
  onSwap,
}: {
  route: Stepped;
  /** Where the whole route ends, for naming the last walk. */
  toName: string;
  date: DateStr;
  tz: string;
  clock: Clock;
  /** Whether the timetable can be asked about these legs: only for routes from the open timetables. */
  timetabled: boolean;
  /** Takes another train on the ride at `index`. Left out where the route can't be changed. */
  onSwap?: (index: number, train: Train) => void;
}) {
  const { legs } = route;
  return (
    <ol className="tp-steps">
      {legs.map((leg, i) => {
        if (leg.mode !== 'walk') {
          // Keyed by the train, so a ride that was swapped starts closed with nothing loaded.
          return <Ride key={`${i}:${leg.start}:${leg.line}`} leg={leg} detail={route.detail[i] ?? null} index={i} legs={legs} date={date} tz={tz} clock={clock} timetabled={timetabled} onSwap={onSwap} />;
        }
        const length = leg.end - leg.start;
        const meters = route.detail[i]?.meters ?? null;
        // A walk of no length at either end only says the route starts or ends at a station.
        if (length === 0 && (i === 0 || i === legs.length - 1)) return null;
        return (
          <li key={i} className="tp-step" data-walk>
            <span className="tp-at">{clockText(leg.start, clock)}</span>
            <div className="tp-what">
              Walk {length > 0 ? formatDuration(length) : 'a few steps'}
              {meters !== null && meters >= 50 ? ` (${meters >= 1000 ? `${(meters / 1000).toFixed(1)} km` : `${Math.round(meters / 10) * 10} m`})` : ''}
              {leg.to ? ` to ${leg.to}` : i === legs.length - 1 && toName ? ` to ${toName}` : ''}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
