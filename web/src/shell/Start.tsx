import { useEffect, useId, useState } from 'react';
import { ArrowRight, FolderOpen } from 'lucide-react';
import { DEFAULT_CATEGORIES, DEFAULT_PARTS, addDays, isDateStr, localZone, newId, nowInZone } from '@shared';
import type { TripFile } from '@shared';
import { listSeeds, loadSeed, pickTripFile } from '../lib/files.ts';
import { dateSpan } from '../plan/format.ts';
import { useAccount } from '../store/account.ts';
import { useLive } from '../store/live.ts';
import { isLocalAway, peekLocal, readClosed, useTrip } from '../store/trip.ts';
import { AttrRow, Capsule, Field, Notice, SectionHeading, SheetHeader, dismissProblems } from '../ui/index.ts';
import { AccountCard, OpeningCard } from './StartShared.tsx';

function newTrip(name: string, startDate: string, endDate: string): TripFile {
  return {
    version: 4,
    state: {
      trip: {
        id: newId('tr'),
        name,
        tz: localZone(),
        startDate,
        endDate,
        currency: 'USD',
        usesParts: true,
        parts: DEFAULT_PARTS,
        categories: DEFAULT_CATEGORIES,
      },
      days: {},
      events: {},
      places: {},
      stays: {},
    },
  };
}

/**
 * Shown when no trip is open: start one, open a saved file, go back to the trip of this
 * browser, open one from the account, or (in development) load an import. A shared trip being
 * opened from its link shows here until it is ready, or says why it could not be.
 */
export function Start() {
  const open = useTrip((s) => s.open);
  const openLocal = useTrip((s) => s.openLocal);
  const today = nowInZone(localZone()).date;
  const [name, setName] = useState('');
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(addDays(today, 6));
  const [error, setError] = useState('');
  const [seeds, setSeeds] = useState<string[]>([]);
  const [closed] = useState(readClosed);
  // The trip of this browser, kept while a shared one was open (and so not "closed").
  const [local] = useState(() => (isLocalAway() ? peekLocal() : null));
  const id = useId();
  // Someone signed in mostly comes back for the trips in their account: those go first.
  const signedIn = useAccount((s) => s.account !== null && s.status !== 'signed-out' && s.status !== 'unavailable');
  const busy = useLive((s) => s.status === 'opening' || s.error !== null);
  // A link that asks to sign in already offers it, for that trip.
  const asksToSignIn = useLive((s) => s.error?.code === 'signed-out');

  useEffect(() => {
    void listSeeds().then(setSeeds);
  }, []);

  const create = () => {
    if (!name.trim()) return setError('Give the trip a name.');
    if (!isDateStr(from) || !isDateStr(to)) return setError('Pick the first and last day.');
    if (to < from) return setError('The last day is before the first.');
    open(newTrip(name.trim(), from, to));
  };

  const openFile = async () => {
    try {
      const file = await pickTripFile();
      if (!file) return;
      open(file);
      // A message about a file that would not open, from before the trip was closed, is old news.
      dismissProblems();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open that file.');
    }
  };

  const openSeed = async (seed: string) => {
    const file = await loadSeed(seed);
    if (file) open(file);
    else setError(`${seed} is not a trip file.`);
  };

  return (
    <main className="grid min-h-dvh place-items-center bg-canvas p-4 text-ink">
      <div className="flex w-full max-w-[480px] flex-col gap-4">
        <OpeningCard />
        {signedIn && <AccountCard />}
        <div className="border border-rule-strong bg-card">
          <SheetHeader title="Trip planner" />
          <form
            className="px-4 pt-4 pb-5"
            onSubmit={(e) => {
              e.preventDefault();
              create();
            }}
          >
            <h1 className="font-display text-[24px] leading-[1.1] font-semibold tracking-[-0.01em]">Plan a trip</h1>
            <p className="mt-1 text-[14px] text-text-2">Days on one side, the map on the other. The trip is kept in this browser.</p>

            <SectionHeading as="h2">New trip</SectionHeading>
            <AttrRow label="Name" labelFor={`${id}-name`}>
              <Field id={`${id}-name`} value={name} onChange={(e) => setName(e.target.value)} placeholder="Japan in winter" className="w-56" autoFocus={!busy} />
            </AttrRow>
            <AttrRow label="First day" labelFor={`${id}-from`}>
              <Field id={`${id}-from`} type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-56" />
            </AttrRow>
            <AttrRow label="Last day" labelFor={`${id}-to`} last>
              <Field id={`${id}-to`} type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} className="w-56" />
            </AttrRow>
            {error && <Notice title={error} className="mt-3" />}
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <Capsule type="submit" variant="primary" icon={<ArrowRight aria-hidden />}>
                Start planning
              </Capsule>
              <Capsule icon={<FolderOpen aria-hidden />} onClick={() => void openFile()}>
                Open a trip file
              </Capsule>
            </div>

            {local && (
              <>
                <SectionHeading as="h2">On this device</SectionHeading>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <p className="min-w-0 flex-1 basis-40">
                    <span className="font-medium">{local.name}</span>
                    <span className="block text-[11.5px] text-text-2">{dateSpan(local.startDate, local.endDate)}</span>
                  </p>
                  <Capsule aria-label={`Open ${local.name}`} onClick={openLocal}>
                    Open
                  </Capsule>
                </div>
              </>
            )}

            {closed && (
              <>
                <SectionHeading as="h2">Last closed in this browser</SectionHeading>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <p className="min-w-0 flex-1 basis-40">
                    <span className="font-medium">{closed.state.trip.name}</span>
                    <span className="block text-[11.5px] text-text-2">{dateSpan(closed.state.trip.startDate, closed.state.trip.endDate)}</span>
                  </p>
                  <Capsule onClick={() => open(closed)}>Reopen</Capsule>
                </div>
              </>
            )}

            {seeds.length > 0 && (
              <>
                <SectionHeading as="h2">Imported on this machine</SectionHeading>
                <ul className="flex flex-col gap-1.5">
                  {seeds.map((seed) => (
                    <li key={seed}>
                      <Capsule icon={<ArrowRight aria-hidden />} onClick={() => void openSeed(seed)}>
                        {seed.replace(/\.json$/, '')}
                      </Capsule>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </form>
        </div>
        {!signedIn && !asksToSignIn && <AccountCard />}
      </div>
    </main>
  );
}
