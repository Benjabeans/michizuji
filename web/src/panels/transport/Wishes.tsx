/**
 * "Search again, your way": what the person wants of a route beyond its two ends and its
 * time. A station it must pass through, the kinds of ride it may use, how many changes it
 * may have, and how far it may walk to a station. Each change asks for routes again.
 */
import { useEffect, useId, useRef, useState } from 'react';
import { timetable } from '../../routes/providers.ts';
import type { Station } from '../../routes/timetable.ts';
import { RIDE_KINDS, RouteError } from '../../routes/types.ts';
import type { RideKind, RouteWishes } from '../../routes/types.ts';
import { Chip, Field, Segmented, TextButton } from '../../ui/index.ts';
import { Row } from '../event/bits.tsx';

const RIDE_NAME: Record<RideKind, string> = { rail: 'Train', subway: 'Subway', tram: 'Tram', bus: 'Bus', ferry: 'Ferry' };
/** The service takes at most two. */
const MAX_VIA = 2;
/** The walk to a station the service allows when nothing is said. */
const DEFAULT_WALK = 30;

/** True when nothing is asked for beyond the two ends and the time. */
export function noWishes(w: RouteWishes | undefined): boolean {
  return !w || (!w.via?.length && !w.rides && w.maxChanges === undefined && w.walkMin === undefined);
}

export function Wishes({
  wishes,
  via,
  onVia,
  near,
  onChange,
}: {
  wishes: RouteWishes;
  /** The stations picked to go via, for their names: the wishes hold only their ids. Kept by the caller, so they outlast this form. */
  via: Station[];
  onVia: (stations: Station[]) => void;
  near: { lat: number; lng: number };
  onChange: (wishes: RouteWishes) => void;
}) {
  const uid = useId();
  const [text, setText] = useState('');
  const [found, setFound] = useState<{ state: 'idle' | 'loading' | 'error'; stations: Station[]; message?: string }>({ state: 'idle', stations: [] });
  const request = useRef<AbortController | null>(null);

  // A station is looked up a moment after the typing stops, so a name being typed asks once.
  useEffect(() => {
    request.current?.abort();
    const q = text.trim();
    if (q.length < 2) {
      setFound({ state: 'idle', stations: [] });
      return;
    }
    const mine = new AbortController();
    request.current = mine;
    const timer = setTimeout(() => {
      setFound((f) => ({ ...f, state: 'loading' }));
      timetable.stations(q, near, mine.signal).then(
        (stations) => !mine.signal.aborted && setFound({ state: 'idle', stations }),
        (err: unknown) => !mine.signal.aborted && setFound({ state: 'error', stations: [], message: err instanceof RouteError ? err.message : 'The stations could not be looked up.' }),
      );
    }, 350);
    return () => {
      clearTimeout(timer);
      mine.abort();
    };
  }, [text, near.lat, near.lng]);

  const setStations = (next: Station[]) => {
    onVia(next);
    const { via: _old, ...rest } = wishes;
    onChange(next.length > 0 ? { ...rest, via: next.map((s) => s.id) } : rest);
  };
  const rides = wishes.rides ?? RIDE_KINDS;
  const toggleRide = (kind: RideKind) => {
    const next = RIDE_KINDS.filter((k) => (k === kind ? !rides.includes(k) : rides.includes(k)));
    // The last one stays on: a search that may use nothing finds nothing.
    if (next.length === 0) return;
    const { rides: _old, ...rest } = wishes;
    onChange(next.length === RIDE_KINDS.length ? rest : { ...rest, rides: next });
  };
  const changes = wishes.maxChanges === undefined ? 'any' : wishes.maxChanges === 0 ? 'none' : 'one';
  const walk = wishes.walkMin ?? DEFAULT_WALK;

  return (
    <div className="tp-wishes">
      <Row label="Go via" labelFor={`${uid}-via`} grow wrap>
        <span className="flex w-full flex-col gap-1.5">
          {via.map((station) => (
            <span key={station.id} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate">
                {station.name}
                {station.hint && <span className="text-text-2"> {station.hint}</span>}
              </span>
              <TextButton aria-label={`Don't go via ${station.name}`} onClick={() => setStations(via.filter((s) => s.id !== station.id))}>
                Remove
              </TextButton>
            </span>
          ))}
          {via.length < MAX_VIA && (
            <Field
              id={`${uid}-via`}
              className="w-full text-left"
              autoComplete="off"
              spellCheck={false}
              placeholder={via.length === 0 ? 'A station it must pass through' : 'And then'}
              value={text}
              onChange={(e) => setText(e.target.value)}
              aria-controls={`${uid}-found`}
            />
          )}
        </span>
      </Row>
      <div id={`${uid}-found`} aria-live="polite">
        {found.state === 'loading' && found.stations.length === 0 && <p className="tp-note">Looking for stations …</p>}
        {found.state === 'error' && <p className="tp-note">{found.message}</p>}
        {found.state === 'idle' && text.trim().length >= 2 && found.stations.length === 0 && <p className="tp-note">No station by that name in the timetables.</p>}
        {found.stations.length > 0 && (
          <ul className="tp-box mb-2">
            {found.stations.map((station) => (
              <li key={station.id}>
                <button
                  type="button"
                  className="tp-pick tap"
                  onClick={() => {
                    setText('');
                    if (!via.some((s) => s.id === station.id)) setStations([...via, station]);
                  }}
                >
                  <span className="min-w-0 flex-1 truncate font-medium">{station.name}</span>
                  <span className="shrink-0 text-[11.5px] text-text-2">{station.hint || station.rides.map((r) => RIDE_NAME[r]).join(', ')}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <Row label="Ride" wrap>
        <span className="flex flex-wrap justify-end gap-1.5" role="group" aria-label="Kinds of ride to use">
          {RIDE_KINDS.map((kind) => (
            <Chip key={kind} on={rides.includes(kind)} onClick={() => toggleRide(kind)}>
              {RIDE_NAME[kind]}
            </Chip>
          ))}
        </span>
      </Row>
      <Row label="Changes" wrap>
        <Segmented<'any' | 'one' | 'none'>
          label="The most changes"
          variant="latch"
          options={[
            { value: 'any', label: 'Any' },
            { value: 'one', label: '1 at most' },
            { value: 'none', label: 'None' },
          ]}
          value={changes}
          onChange={(v) => {
            const { maxChanges: _old, ...rest } = wishes;
            onChange(v === 'any' ? rest : { ...rest, maxChanges: v === 'none' ? 0 : 1 });
          }}
        />
      </Row>
      <Row label="On foot" wrap last>
        <Segmented<number>
          label="The longest walk to or from a station"
          variant="latch"
          options={[
            { value: 15, label: '15 min' },
            { value: 30, label: '30 min' },
            { value: 60, label: '60 min' },
          ]}
          value={walk}
          onChange={(v) => {
            const { walkMin: _old, ...rest } = wishes;
            onChange(v === DEFAULT_WALK ? rest : { ...rest, walkMin: v });
          }}
        />
      </Row>
    </div>
  );
}
