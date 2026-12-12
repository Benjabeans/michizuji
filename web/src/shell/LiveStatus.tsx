import { LogIn } from 'lucide-react';
import { signInWithGoogle, useAccount } from '../store/account.ts';
import { useLive, wakeLive } from '../store/live.ts';
import type { LiveStatus as Status } from '../store/live.ts';
import { useTrip } from '../store/trip.ts';
import { useUi } from '../store/ui.ts';
import { Avatar, Capsule, IconButton, Stamp, TextButton } from '../ui/index.ts';
import { useOffersSignIn } from './AccountMenu.tsx';
import { paintFor } from './people.ts';

const WORD: Record<Exclude<Status, 'idle'>, string> = {
  opening: 'Connecting',
  connecting: 'Connecting',
  live: 'Live',
  offline: 'Offline',
  'signed-out': 'Signed out',
};

/** At most this many faces of the others here; past it, "+n". */
const FACES = 3;

/**
 * How a shared trip stands, beside its name in the header: a lamp and a word (mint while
 * live), the others who have it open, changes waiting to be sent, and "View only" for a viewer.
 * It opens the Share panel, with everyone on the trip. Signed out, it offers to sign in again,
 * unless the header already does. On a phone only the lamp and the counts show; the words are
 * still read out.
 */
export function LiveStatus() {
  const role = useTrip((s) => s.role);
  const status = useLive((s) => s.status);
  const waiting = useLive((s) => s.waiting);
  const you = useLive((s) => s.you);
  const members = useLive((s) => s.members);
  const here = useLive((s) => s.here);
  const google = useAccount((s) => s.signIn.google);
  const headerSignsIn = useOffersSignIn();
  if (role === null || status === 'idle') return null;

  const word = WORD[status];
  // Who is here is only known while the connection is up.
  const others = status === 'live' ? members.filter((m) => m.id !== you && here.includes(m.id)) : [];
  const faces = others.slice(0, FACES);
  const more = others.length - faces.length;
  const stuck = waiting > 0 && (status === 'offline' || status === 'signed-out');
  const label = [word, others.length > 0 && `here now: ${others.map((m) => m.name).join(', ')}`, stuck && `${waiting} waiting to be sent`, role === 'viewer' && 'view only'].filter(Boolean).join(', ');
  const signIn = status === 'signed-out' && google && !headerSignsIn;

  return (
    <div className="flex min-w-0 shrink-0 items-center gap-2">
      <button type="button" className="tap strip-chip gap-2 !px-2" aria-label={label} title={label} onClick={() => useUi.getState().openPanel({ kind: 'share' })}>
        <span className="feed-lamp" data-stale={status === 'offline' || undefined} data-off={(status !== 'live' && status !== 'offline') || undefined} aria-hidden />
        <span className="max-sm:hidden" aria-hidden>
          {word}
        </span>
        {stuck && (
          <span className="tnum text-[12px] text-on-strip-2" aria-hidden>
            <span className="max-sm:hidden">{waiting} waiting</span>
            <span className="sm:hidden">{waiting}</span>
          </span>
        )}
        {faces.length > 0 && (
          <span className="flex items-center gap-0.5 max-sm:hidden" aria-hidden>
            {faces.map((m) => (
              <Avatar key={m.id} name={m.name} paint={paintFor(m.id)} className="!size-5 !text-[11px]" />
            ))}
            {more > 0 && <span className="tnum ml-0.5 text-[12px] text-on-strip-2">+{more}</span>}
          </span>
        )}
        {faces.length > 0 && (
          <span className="tnum text-[12px] text-on-strip-2 sm:hidden" aria-hidden>
            +{others.length}
          </span>
        )}
      </button>
      {role === 'viewer' && (
        <span className="max-md:hidden" aria-hidden>
          <Stamp>View only</Stamp>
        </span>
      )}
      {signIn && (
        <>
          <Capsule variant="strip" icon={null} className="max-sm:hidden" onClick={() => signInWithGoogle()}>
            Sign in
          </Capsule>
          <IconButton label="Sign in" tone="strip" className="sm:hidden" onClick={() => signInWithGoogle()}>
            <LogIn aria-hidden />
          </IconButton>
        </>
      )}
      {/* Said once when the connection comes and goes, for those who can't see the lamp. */}
      <span className="sr-only" role="status">
        {status === 'live' || status === 'offline' || status === 'signed-out' ? word : ''}
      </span>
    </div>
  );
}

/**
 * A line under the header while changes made here can't be sent: there is no connection, or
 * the person has been signed out. It says they are kept, and when they will go.
 */
export function LiveBar() {
  const role = useTrip((s) => s.role);
  const status = useLive((s) => s.status);
  const waiting = useLive((s) => s.waiting);
  if (role === null || waiting === 0 || (status !== 'offline' && status !== 'signed-out')) return null;
  return (
    <div className="no-print flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-b border-warn bg-[color-mix(in_oklab,var(--warn)_10%,var(--card))] px-4 py-2 text-[13px]">
      <p className="min-w-0 flex-1">
        <span className="font-semibold">{waiting === 1 ? '1 change is waiting to be sent.' : `${waiting} changes are waiting to be sent.`}</span>{' '}
        <span className="text-text-2">
          {status === 'offline' ? 'They are kept in this browser and go as soon as the connection is back.' : 'They are kept in this browser and go once you sign in again.'}
        </span>
      </p>
      {status === 'offline' && <TextButton onClick={wakeLive}>Try now</TextButton>}
    </div>
  );
}
