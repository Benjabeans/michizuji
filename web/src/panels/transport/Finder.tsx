/**
 * The routes for one stretch of a day: the ones the timetables offer between its two stops,
 * with the one kept in the plan among them. Looking at one draws it on the map and shows its
 * steps; "Use this route" keeps it. The search can be steered (leave at or arrive by, a
 * station to go via, kinds of ride, changes, walking), and a ride can be swapped for another
 * train from the timetable.
 *
 * A search runs when the panel opens and when something about it is changed here. Each sends
 * the two positions and the time, nothing else.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ArrowRight, Check, SlidersHorizontal } from 'lucide-react';
import { formatDuration, formatTime, routeSpan } from '@shared';
import type { Clock, DateStr, DayHop, HopOwner, RouteLeg, Transport } from '@shared';
import { clockText, costText } from '../../plan/format.ts';
import { Chain, Strip } from '../../routes/Chain.tsx';
import { chainText, changesOf, changesText } from '../../routes/names.ts';
import { providersFor } from '../../routes/providers.ts';
import { earlierQuery, laterQuery, rankOptions, typedTime } from '../../routes/rank.ts';
import { swapTrain } from '../../routes/swap.ts';
import type { Stepped } from '../../routes/swap.ts';
import type { Station, Train } from '../../routes/timetable.ts';
import { assumedTime, canLeave, onDay } from '../../routes/travel.ts';
import { RouteError } from '../../routes/types.ts';
import type { RouteProvider, RouteProviderId, RouteQuery, RouteWishes } from '../../routes/types.ts';
import { keepRoute } from '../../store/actions.ts';
import { useUi } from '../../store/ui.ts';
import { Capsule, LoadingBar, Notice, Segmented, TextButton } from '../../ui/index.ts';
import { DraftInput, FieldError, Row } from '../event/bits.tsx';
import { readClockTime } from '../event/parse.ts';
import { useDraft } from '../event/useDraft.ts';
import { Steps } from './Steps.tsx';
import { Wishes, noWishes } from './Wishes.tsx';

const TIME_ERROR = 'Type one time, such as "9", "9:30" or "5pm".';

type Spot = { lat: number; lng: number };

/** Google Maps directions between the two spots, as a second opinion. */
export function googleDirections(from: Spot, to: Spot, onFoot: boolean): string {
  const q = new URLSearchParams({ api: '1', origin: `${from.lat},${from.lng}`, destination: `${to.lat},${to.lng}`, travelmode: onFoot ? 'walking' : 'transit' });
  return `https://www.google.com/maps/dir/?${q.toString()}`;
}

/** One route in the list. */
interface Shown extends Stepped {
  id: string;
  start: number;
  end: number;
  transfers: number;
  fare: { amount: number; currency: string; perPerson: boolean } | null;
  caution: string | null;
  /** It is the route kept in the plan. */
  inPlan: boolean;
  /** It was put together here, by taking another train on one of its rides. */
  picked: boolean;
}

const legsKey = (legs: readonly RouteLeg[]): string => legs.map((l) => `${l.mode}:${l.line}:${l.from}:${l.to}:${l.start}:${l.end}`).join('>');

/**
 * What the first search asks. A kept route that still fits is looked for around its own
 * departure. Otherwise, as the suggested way is timed (travelNeed): arrive by when the stop it
 * is for starts, else leave when the stop before ends (after midnight too), else leave at
 * the time of day assumed for the stretch.
 */
function firstQuery(hop: DayHop, date: DateStr, tz: string, kept: Transport | null, wishes: RouteWishes | undefined): RouteQuery {
  const ends = { from: { lat: hop.from[1], lng: hop.from[0] }, to: { lat: hop.to[1], lng: hop.to[0] }, date, tz, ...(wishes ? { wishes } : null) };
  if (kept && canLeave(kept.start)) return { ...ends, time: kept.start, arriveBy: false };
  if (onDay(hop.arriveBy)) return { ...ends, time: hop.arriveBy, arriveBy: true };
  if (canLeave(hop.leaveAt)) return { ...ends, time: hop.leaveAt, arriveBy: false };
  return { ...ends, time: assumedTime(hop), arriveBy: false };
}

type Result = { kind: 'loading' } | { kind: 'done'; options: Shown[]; found: number } | { kind: 'error'; error: RouteError };

export function Finder({
  owner,
  hop,
  date,
  tz,
  clock,
  kept,
  onFoot,
  visible = true,
}: {
  owner: HopOwner;
  hop: DayHop;
  date: DateStr;
  tz: string;
  clock: Clock;
  /** The route kept for this stretch, while it still runs between its two stops. */
  kept: Transport | null;
  /** Only the walk the whole way. */
  onFoot: boolean;
  /** False while it is put away (the menu's Route is shut): the route looked at is then not drawn on the map. */
  visible?: boolean;
}) {
  const uid = useId();
  const navitimeKey = useUi((s) => s.navitimeKey);
  const providers = useMemo(() => providersFor(navitimeKey), [navitimeKey]);
  const [providerId, setProviderId] = useState<RouteProviderId>('transitous');
  const provider = providers.find((p) => p.id === providerId) ?? providers[0]!;
  const [query, setQuery] = useState<RouteQuery>(() => firstQuery(hop, date, tz, kept, onFoot ? { onFoot: true } : undefined));
  const [result, setResult] = useState<Result>({ kind: 'loading' });
  // The kept route starts open, so its steps are there at once.
  const [openId, setOpenId] = useState<string | null>(kept ? 'kept' : null);
  const openNow = useRef(openId);
  openNow.current = openId;
  const visibleNow = useRef(visible);
  visibleNow.current = visible;
  const [picked, setPicked] = useState<Shown | null>(null);
  const [swap, setSwap] = useState<{ state: 'idle' | 'busy' | 'failed'; message?: string }>({ state: 'idle' });
  const [steering, setSteering] = useState(false);
  /** The stations picked to go via, kept for their names: the search holds only their ids. */
  const [viaStations, setViaStations] = useState<Station[]>([]);
  const request = useRef<AbortController | null>(null);
  const swapRequest = useRef<AbortController | null>(null);

  const search = (q: RouteQuery, p: RouteProvider) => {
    request.current?.abort();
    swapRequest.current?.abort();
    const mine = new AbortController();
    request.current = mine;
    setQuery(q);
    setProviderId(p.id);
    setPicked(null);
    setSwap({ state: 'idle' });
    setOpenId((id) => (id === 'kept' ? id : null));
    useUi.getState().setRoutePreview(null);
    setResult({ kind: 'loading' });
    p.find(q, mine.signal).then(
      (found) => {
        if (mine.signal.aborted) return;
        const options = rankOptions(found, q).map((o): Shown => ({ ...o, detail: o.legs.map((_, i) => o.detail?.[i] ?? null), inPlan: false, picked: false }));
        setResult({ kind: 'done', options, found: found.length });
        // With nothing open, the first one found opens, so its steps and the button to take it
        // are there without a click, and it is the one drawn on the map.
        const lead = options[0];
        if (lead && openNow.current === null) {
          setOpenId(lead.id);
          if (visibleNow.current) useUi.getState().setRoutePreview({ owner, key: lead.id, legs: lead.legs });
        }
      },
      (err: unknown) => {
        if (mine.signal.aborted) return;
        setResult({ kind: 'error', error: err instanceof RouteError ? err : new RouteError('service', 'The routes could not be read. Try again.') });
      },
    );
  };

  // The first search starts a moment after the list appears, so a list that is taken down at
  // once (as React does once in development) asks nothing.
  const first = useRef({ query, provider });
  useEffect(() => {
    const timer = setTimeout(() => search(first.current.query, first.current.provider), 0);
    return () => {
      clearTimeout(timer);
      request.current?.abort();
      swapRequest.current?.abort();
      useUi.getState().setRoutePreview(null);
      useUi.getState().setRouteHover(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const time = useDraft(formatTime(query.time, clock), (text) => {
    const r = readClockTime(text);
    if (!r.ok || r.value === null) return TIME_ERROR;
    search({ ...query, time: typedTime(r.value, query.time) }, provider);
    return null;
  });

  // The list: a route put together here first, then the one in the plan, then what was found.
  const found = result.kind === 'done' ? result.options : [];
  const keptLegs = kept?.route?.legs ?? null;
  const keptKey = keptLegs ? legsKey(keptLegs) : null;
  const list = useMemo<Shown[]>(() => {
    const out: Shown[] = [];
    let seen = false;
    const rest = found.map((o) => {
      const inPlan = keptKey !== null && legsKey(o.legs) === keptKey;
      seen ||= inPlan;
      return inPlan ? { ...o, inPlan } : o;
    });
    if (picked) out.push(picked);
    if (kept?.route && keptLegs && !seen && !(picked && legsKey(picked.legs) === keptKey)) {
      const span = routeSpan(kept.route);
      out.push({ id: 'kept', start: span.start, end: span.end, transfers: changesOf(keptLegs), legs: keptLegs, detail: keptLegs.map(() => null), fare: null, caution: null, inPlan: true, picked: false });
    }
    return [...out, ...rest];
  }, [found, picked, kept, keptLegs, keptKey]);
  // One of them is the fastest: of those that take the least time, the one listed first.
  const fastest = found.length > 1 ? found.reduce((best, o) => (o.end - o.start < best.end - best.start ? o : best)).id : null;
  const isOpen = (o: Shown) => openId === o.id || (openId === 'kept' && o.inPlan);

  // Put away, the route looked at leaves the map to the one in the plan; brought back, it is drawn again.
  const lookedAt = list.find(isOpen) ?? null;
  const lookedNow = useRef(lookedAt);
  lookedNow.current = lookedAt;
  const wasVisible = useRef(visible);
  useEffect(() => {
    if (wasVisible.current === visible) return;
    wasVisible.current = visible;
    const option = lookedNow.current;
    useUi.getState().setRoutePreview(visible && option && !option.inPlan ? { owner, key: option.id, legs: option.legs } : null);
    if (!visible) useUi.getState().setRouteHover(null);
  }, [visible, owner]);

  // A route under the pointer (or the keyboard's focus) is drawn faintly on the map beside the
  // one that is there, so two can be compared without opening either. One already on the map,
  // the open one or the plan's own, needs no preview.
  //
  // The list shifts when a route is kept or opened, and a row can slide under a pointer that
  // has not moved; the browser then says the pointer entered it. That row is not being pointed
  // at, so a pointer that is where it last was is not listened to until it moves.
  const pointerAt = useRef<{ x: number; y: number } | null>(null);
  const point = (option: Shown, on: boolean, at?: { x: number; y: number }) => {
    const ui = useUi.getState();
    if (!on) {
      if (ui.routeHover?.key === option.id) ui.setRouteHover(null);
      return;
    }
    if (at) {
      const still = pointerAt.current !== null && pointerAt.current.x === at.x && pointerAt.current.y === at.y;
      pointerAt.current = at;
      if (still) return;
    }
    const drawn = isOpen(option) || (option.inPlan && lookedNow.current === null);
    ui.setRouteHover(drawn ? null : { owner, key: option.id, legs: option.legs });
  };

  const look = (option: Shown) => {
    const opening = !isOpen(option);
    setOpenId(opening ? option.id : null);
    setSwap({ state: 'idle' });
    // The route in the plan is on the map already; any other is drawn in its place while it is looked at.
    useUi.getState().setRoutePreview(opening && !option.inPlan ? { owner, key: option.id, legs: option.legs } : null);
    useUi.getState().setRouteHover(null);
  };

  const use = (option: Shown) => {
    const done = keepRoute(owner, { start: option.start, end: option.end, legs: option.legs, fare: option.fare, date: query.date, from: query.from, to: query.to, keep: provider.keepsRoute });
    if (!done) return;
    setPicked(null);
    setOpenId('kept');
    useUi.getState().setRoutePreview(null);
    useUi.getState().setRouteHover(null);
  };

  const takeTrain = (option: Shown, index: number, train: Train) => {
    swapRequest.current?.abort();
    const mine = new AbortController();
    swapRequest.current = mine;
    setSwap({ state: 'busy' });
    swapTrain({ route: option, index, train, query, find: (q, signal) => provider.find(q, signal), signal: mine.signal }).then(
      (swapped) => {
        if (mine.signal.aborted) return;
        if (!swapped) return setSwap({ state: 'failed', message: 'No way was found to fit the rest of the route around that train.' });
        const next: Shown = { ...swapped, id: `picked:${Date.now()}`, fare: null, caution: null, inPlan: false, picked: true };
        setPicked(next);
        setOpenId(next.id);
        setSwap({ state: 'idle' });
        if (visibleNow.current) useUi.getState().setRoutePreview({ owner, key: next.id, legs: next.legs });
      },
      (err: unknown) => {
        if (mine.signal.aborted) return;
        setSwap({ state: 'failed', message: err instanceof RouteError ? err.message : 'The rest of the route could not be found. Try again.' });
      },
    );
  };

  const shown = found;
  const later = laterQuery(query, shown);
  const earlier = earlierQuery(query, shown);
  const steered = !noWishes(query.wishes);

  return (
    <div className="mt-2">
      <Row label="When" wrap>
        <Segmented<'leave' | 'arrive'>
          label="Leave at or arrive by"
          options={[
            { value: 'leave', label: 'Leave at' },
            { value: 'arrive', label: 'Arrive by' },
          ]}
          value={query.arriveBy ? 'arrive' : 'leave'}
          onChange={(v) => search({ ...query, arriveBy: v === 'arrive' }, provider)}
        />
        <DraftInput aria-label={query.arriveBy ? 'Arrive by' : 'Leave at'} display draft={time} errorId={`${uid}-time-err`} className={clock === '12' ? 'w-[96px]' : 'w-[76px]'} />
      </Row>
      <FieldError id={`${uid}-time-err`} error={time.error} />
      {providers.length > 1 && !onFoot && (
        <Row label="Ask">
          <Segmented<RouteProviderId>
            label="Where the routes come from"
            options={providers.map((p) => ({ value: p.id, label: p.name }))}
            value={provider.id}
            onChange={(id) => search(query, providers.find((p) => p.id === id) ?? provider)}
          />
        </Row>
      )}
      {!onFoot && provider.id === 'transitous' && (
        <>
          <p className="py-1.5">
            <TextButton aria-expanded={steering} aria-controls={`${uid}-wishes`} onClick={() => setSteering(!steering)}>
              <SlidersHorizontal className="size-3.5" aria-hidden />
              Search options{steered ? ' (in use)' : ''}
            </TextButton>
            {steered && (
              <TextButton
                className="ml-4"
                onClick={() => {
                  setViaStations([]);
                  search({ ...query, wishes: undefined }, provider);
                }}
              >
                Clear them
              </TextButton>
            )}
          </p>
          {steering && (
            <div id={`${uid}-wishes`}>
              <Wishes
                wishes={query.wishes ?? {}}
                via={viaStations}
                onVia={setViaStations}
                near={query.from}
                onChange={(wishes) => search({ ...query, wishes: noWishes(wishes) ? undefined : wishes }, provider)}
              />
            </div>
          )}
        </>
      )}

      <div className="mt-2" aria-live="polite">
        {result.kind === 'loading' && <LoadingBar label="Finding routes …" />}
        {result.kind === 'error' && (
          <Notice title={result.error.message} onRetry={result.error.kind === 'key' ? undefined : () => search(query, provider)}>
            {result.error.kind === 'key' ? <TextButton onClick={() => useUi.getState().openPanel({ kind: 'settings' })}>Open settings</TextButton> : undefined}
          </Notice>
        )}
        {result.kind === 'done' && found.length === 0 && (
          <p className="py-2 text-text-2">
            {onFoot
              ? 'No walk was found between these two: it is more than three hours on foot, or there is no path.'
              : result.found > 0
                ? 'Nothing leaves on this day around that time.'
                : steered
                  ? 'No routes were found that way. Loosen the search options, or try another time.'
                  : 'No routes were found between these two places.'}{' '}
            {!steered && 'Try another time, type your own, or open it in Google Maps.'}
          </p>
        )}
        {list.length > 0 && (
          <>
            {result.kind === 'done' && (
              <p className="sr-only" role="status">
                {found.length === 1 ? '1 route found' : `${found.length} routes found`}
              </p>
            )}
            <ul className="tp-routes">
              {list.map((option) => (
                <OptionRow
                  key={option.id}
                  option={option}
                  clock={clock}
                  date={date}
                  tz={tz}
                  toName={hop.toName}
                  open={isOpen(option)}
                  fastest={option.id === fastest && !option.picked}
                  keeps={provider.keepsRoute}
                  timetabled={provider.id === 'transitous'}
                  swap={isOpen(option) ? swap : { state: 'idle' }}
                  onLook={() => look(option)}
                  onPoint={(on, at) => point(option, on, at)}
                  onUse={() => use(option)}
                  onSwap={provider.id === 'transitous' ? (index, train) => takeTrain(option, index, train) : undefined}
                />
              ))}
            </ul>
          </>
        )}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
        {!onFoot && (
          <>
            <TextButton disabled={!earlier} onClick={() => earlier && search(earlier, provider)}>
              Earlier
            </TextButton>
            <TextButton disabled={!later} onClick={() => later && search(later, provider)}>
              Later
            </TextButton>
          </>
        )}
        <a className="link" href={googleDirections(query.from, query.to, onFoot)} target="_blank" rel="noopener">
          Open in Google Maps
        </a>
      </div>
      <p className="mt-2 text-[11.5px] leading-[1.35] text-text-2">
        <a className="link" href={provider.credit.href} target="_blank" rel="noopener">
          {provider.credit.text}
        </a>
        . A search sends it these two positions and the time. Check the times before you travel.
        {!provider.keepsRoute &&
          ` With a RapidAPI key, ${provider.name} works from average journey times, not a particular train's departure, so treat its times as estimates. Its terms don't allow keeping its results: using one saves its times, the names of its lines and its fare, and its path shows only while this list is open.`}
      </p>
    </div>
  );
}

function OptionRow({
  option,
  clock,
  date,
  tz,
  toName,
  open,
  fastest,
  keeps,
  timetabled,
  swap,
  onLook,
  onPoint,
  onUse,
  onSwap,
}: {
  option: Shown;
  clock: Clock;
  date: DateStr;
  tz: string;
  toName: string;
  open: boolean;
  fastest: boolean;
  keeps: boolean;
  timetabled: boolean;
  swap: { state: 'idle' | 'busy' | 'failed'; message?: string };
  onLook: () => void;
  /** The pointer came onto the row (`at`: where it is), moved on it, or left it; the keyboard's focus too. */
  onPoint: (on: boolean, at?: { x: number; y: number }) => void;
  onUse: () => void;
  onSwap?: (index: number, train: Train) => void;
}) {
  const detailId = useId();
  const rides = option.legs.filter((leg) => leg.mode !== 'walk').length;
  return (
    <li
      className="tp-route"
      data-open={open || undefined}
      data-in-plan={option.inPlan || undefined}
      // A mouse only: a finger that touches a row is pressing it.
      onPointerEnter={(e) => {
        if (e.pointerType === 'mouse') onPoint(true, { x: e.clientX, y: e.clientY });
      }}
      onPointerMove={(e) => {
        if (e.pointerType === 'mouse') onPoint(true, { x: e.clientX, y: e.clientY });
      }}
      onPointerLeave={() => onPoint(false)}
    >
      <button
        type="button"
        className="tp-route-head tap"
        onFocus={(e) => {
          if (e.currentTarget.matches(':focus-visible')) onPoint(true);
        }}
        onBlur={() => onPoint(false)}
        aria-expanded={open}
        aria-controls={detailId}
        aria-label={`${clockText(option.start, clock)} to ${clockText(option.end, clock)}, ${formatDuration(option.end - option.start)}${rides > 0 ? `, ${changesText(option.transfers)}` : ''}${
          option.fare ? `, ${costText(option.fare)}` : ''
        }, ${chainText(option.legs)}${option.inPlan ? ', in the plan' : ''}${option.picked ? ', your pick' : ''}${fastest ? ', fastest' : ''}`}
        onClick={onLook}
      >
        <span className="flex flex-wrap items-baseline gap-x-2">
          <span className="type-code font-semibold">
            {clockText(option.start, clock)}
            <ArrowRight className="mx-1 inline size-3 align-[-1px]" aria-hidden />
            {clockText(option.end, clock)}
          </span>
          <span className="text-text-2">
            {formatDuration(option.end - option.start)}
            {rides > 0 ? `, ${changesText(option.transfers)}` : ''}
            {option.fare ? `, ${costText(option.fare)}` : ''}
          </span>
        </span>
        <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
          <Chain legs={option.legs} />
          {option.inPlan && (
            <span className="tag" data-kind="solid">
              In the plan
            </span>
          )}
          {option.picked && <span className="tag">Your pick</span>}
          {fastest && <span className="tag">Fastest</span>}
          {rides === 0 && <span className="tag">On foot</span>}
        </span>
        <Strip legs={option.legs} />
        {option.caution && <span className="mt-1 block text-[11.5px] leading-[1.35] text-text-2">{option.caution}</span>}
      </button>
      {open && (
        <div id={detailId} className="tp-route-body">
          <Steps route={option} toName={toName} date={date} tz={tz} clock={clock} timetabled={timetabled} onSwap={onSwap} />
          {swap.state === 'busy' && (
            <p className="tp-note" role="status">
              Moving the rest of the route to fit …
            </p>
          )}
          {swap.state === 'failed' && <Notice tone="warn" className="mt-2" title={swap.message} />}
          {!option.inPlan && (
            <Capsule variant="primary" icon={<Check />} className="mt-2" onClick={onUse}>
              {keeps ? 'Use this route' : 'Use these times'}
            </Capsule>
          )}
        </div>
      )}
    </li>
  );
}
