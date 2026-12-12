/**
 * The parts of the start screen about accounts and shared trips: the shared trip being opened
 * (or why it could not be), the trips in the person's account, and signing in.
 */
import { useEffect } from 'react';
import { ArrowRight, RotateCw } from 'lucide-react';
import type { TripSummary } from '@shared';
import { dateSpan } from '../plan/format.ts';
import { refreshTrips, signInWithGoogle, signOut, useAccount } from '../store/account.ts';
import { clearOpenError, openSharedTrip, useLive } from '../store/live.ts';
import { clearPointer } from '../store/trip.ts';
import { Capsule, GoogleButton, LoadingBar, Notice, SheetHeader, TextButton } from '../ui/index.ts';
import { DevSignIn } from './DevSignIn.tsx';
import { ROLE_LABEL } from './people.ts';

/** True when this page can sign people in at all: there is a trip server, and it offers a way. */
function useSignInOffered(): boolean {
  return useAccount((s) => s.status !== 'unavailable' && (s.signIn.google || s.signIn.dev));
}

/** Forgets the shared trip that could not be opened, so the start screen is just the start again. */
function dismiss(): void {
  clearOpenError();
  clearPointer();
}

/** A shared trip on its way, or why it could not be opened, with what to do about it. */
export function OpeningCard() {
  const status = useLive((s) => s.status);
  const tripId = useLive((s) => s.tripId);
  const error = useLive((s) => s.error);
  const trips = useAccount((s) => s.trips);
  const email = useAccount((s) => s.account?.email ?? null);
  const google = useAccount((s) => s.signIn.google);
  const dev = useAccount((s) => s.signIn.dev);
  const offered = useSignInOffered();

  if (status === 'opening' && tripId) {
    const name = trips?.find((t) => t.id === tripId)?.name;
    return (
      <section className="border border-rule-strong bg-card" aria-label="Opening a shared trip">
        <SheetHeader title="Shared trip" />
        <LoadingBar label={name ? `Opening ${name} …` : 'Opening the shared trip …'} />
      </section>
    );
  }
  if (!error) return null;

  const retry = () => void openSharedTrip(error.tripId);
  const back = `/?trip=${encodeURIComponent(error.tripId)}`;
  let body;
  let actions = null;
  if (error.code === 'signed-out') {
    body = (
      <>
        <h2 className="font-display text-[18px] leading-tight font-semibold">Sign in to open this trip</h2>
        <p className="mt-1 text-[14px] text-text-2">
          {offered ? 'It is shared with particular people. Sign in with the Google account it was shared with.' : 'It is shared with particular people, and this address has no way to sign in.'}
        </p>
        {dev && (
          <div className="mt-4">
            <DevSignIn onDone={retry} />
          </div>
        )}
      </>
    );
    actions = google && <GoogleButton onClick={() => signInWithGoogle(back)} />;
  } else if (error.code === 'not-found') {
    body = (
      <>
        <h2 className="font-display text-[18px] leading-tight font-semibold">This trip isn't shared with you</h2>
        <p className="mt-1 text-[14px] text-text-2">
          {email ? (
            <>
              You are signed in as <span className="font-medium text-ink">{email}</span>. The trip's owner has to invite that email before it opens here.
            </>
          ) : (
            "The trip's owner has to invite the email you sign in with before it opens here."
          )}
        </p>
      </>
    );
    actions = (
      <>
        <Capsule icon={<RotateCw aria-hidden />} onClick={retry}>
          Try again
        </Capsule>
        {google && email && <TextButton onClick={() => void signOut().then(() => signInWithGoogle(back))}>Use another account</TextButton>}
      </>
    );
  } else {
    body = <Notice title={error.message} />;
    actions = (
      <Capsule icon={<RotateCw aria-hidden />} onClick={retry}>
        Try again
      </Capsule>
    );
  }

  return (
    <section className="border border-rule-strong bg-card" aria-label="Shared trip">
      <SheetHeader title="Shared trip" />
      <div className="px-4 pt-4 pb-4">
        {body}
        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
          {actions}
          <TextButton onClick={dismiss}>Not now</TextButton>
        </div>
      </div>
    </section>
  );
}

/**
 * The trips in the person's account, to open; or, signed out, a way to sign in to see them.
 * Nothing where signing in is not offered (no trip server, or none set up for it).
 */
export function AccountCard() {
  const status = useAccount((s) => s.status);
  const account = useAccount((s) => s.account);
  const google = useAccount((s) => s.signIn.google);
  const dev = useAccount((s) => s.signIn.dev);

  if (account && status !== 'signed-out' && status !== 'unavailable') return <YourTrips offline={status === 'offline'} />;
  if (status !== 'signed-out' || !(google || dev)) return null;
  return (
    <section className="border border-rule-strong bg-card" aria-labelledby="start-shared">
      <SheetHeader title="Shared trips" id="start-shared" />
      <div className="px-4 pt-4 pb-5">
        {google && (
          <>
            <p className="text-[14px]">Sign in with Google to see trips shared with you.</p>
            <GoogleButton className="mt-3" onClick={() => signInWithGoogle()} />
          </>
        )}
        {dev && (
          <div className={google ? 'mt-2' : ''}>
            <DevSignIn />
          </div>
        )}
      </div>
    </section>
  );
}

function YourTrips({ offline }: { offline: boolean }) {
  const account = useAccount((s) => s.account)!;
  const trips = useAccount((s) => s.trips);

  // The list as it is now: a trip may have been shared since it was last fetched.
  useEffect(() => {
    void refreshTrips();
  }, []);

  return (
    <section className="border border-rule-strong bg-card" aria-labelledby="start-yours">
      <SheetHeader title="Your trips" id="start-yours" />
      <div className="px-4 pt-3 pb-5">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[13px]">
          <p className="min-w-0 flex-1 text-text-2">
            Signed in as <span className="font-medium text-ink">{account.email}</span>
          </p>
          <TextButton onClick={() => void signOut()}>Sign out</TextButton>
        </div>
        {offline && <p className="mt-2 text-[13px] text-text-2">Offline. This is the list from last time.</p>}
        {trips === null ? (
          <p className="mt-3 text-[13px] text-text-2">Loading …</p>
        ) : trips.length === 0 ? (
          <p className="mt-3 text-text-2">No trips here yet. Move a trip to your account from its trip menu to share it, and trips others share with you show up here.</p>
        ) : (
          <ul className="mt-2 flex list-none flex-col p-0" aria-label="Your trips">
            {trips.map((t) => (
              <TripRow key={t.id} trip={t} />
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function TripRow({ trip }: { trip: TripSummary }) {
  // Whose it is, when it isn't yours.
  const by = trip.role === 'owner' ? null : trip.owner;
  return (
    <li className="border-b border-dashed border-rule last:border-b-0">
      <button type="button" className="group flex min-h-11 w-full items-center gap-3 py-2 text-left hover:bg-sunken focus-visible:outline-offset-[-2px]" onClick={() => void openSharedTrip(trip.id)}>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{trip.name}</span>
          <span className="block text-[11.5px] text-text-2">
            {dateSpan(trip.startDate, trip.endDate)}
            {by && <>, shared by {by}</>}
          </span>
        </span>
        <span className="shrink-0 text-[13px] text-text-2">{ROLE_LABEL[trip.role]}</span>
        <ArrowRight className="size-3.5 shrink-0 text-text-2 group-hover:text-ink" aria-hidden />
      </button>
    </li>
  );
}
