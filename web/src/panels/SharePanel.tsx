import { useEffect, useId, useState, type ReactNode } from 'react';
import { CloudUpload, Copy, Download, Plus, UserMinus, X } from 'lucide-react';
import type { Id, InviteRole, Member, MembersResponse, Role, TripState } from '@shared';
import { downloadTrip } from '../lib/files.ts';
import { copyText } from '../lib/clipboard.ts';
import { api } from '../lib/api.ts';
import { refreshAccount, signInWithGoogle, useAccount } from '../store/account.ts';
import { useLive } from '../store/live.ts';
import { notify } from '../store/notify.ts';
import { tripFileOf, useTrip } from '../store/trip.ts';
import { useUi } from '../store/ui.ts';
import { DevSignIn } from '../shell/DevSignIn.tsx';
import { ROLE_LABEL, messageOf, paintFor } from '../shell/people.ts';
import { LeaveTrip, moveTrip } from '../shell/TripMenu.tsx';
import { Avatar, Capsule, ConfirmDialog, Field, GoogleButton, IconButton, LoadingBar, Notice, SectionHeading, Select, SheetFrame } from '../ui/index.ts';

/** The address that opens a shared trip: the one to send to the people invited. */
export function tripLink(id: Id): string {
  return `${location.origin}/?trip=${encodeURIComponent(id)}`;
}

/**
 * Sharing the open trip. Its owner invites people by email, gives each a role, and sees who is
 * still to sign in; the others see who is on it and can leave. A trip of this browser's own has
 * to be moved to an account first, which needs signing in, which needs the trip server.
 */
export function SharePanel({ state, onClose }: { state: TripState; onClose: () => void }) {
  const { trip } = state;
  const role = useTrip((s) => s.role);
  return (
    <SheetFrame kind="Share" title={trip.name} sub={role ? <YourRole role={role} /> : 'Kept in this browser only'} onClose={onClose} filler>
      {role === null ? <ShareLocal state={state} /> : <ShareShared id={trip.id} name={trip.name} role={role} />}
    </SheetFrame>
  );
}

function YourRole({ role }: { role: Role }) {
  if (role === 'owner') return <>You own this trip.</>;
  if (role === 'editor') return <>You can edit this trip.</>;
  return <>You can look at this trip but not change it.</>;
}

// ---------------------------------------------------------------------------------------------
// A trip of this browser's own

function ShareLocal({ state }: { state: TripState }) {
  const status = useAccount((s) => s.status);
  const account = useAccount((s) => s.account);
  const google = useAccount((s) => s.signIn.google);
  const dev = useAccount((s) => s.signIn.dev);
  const [busy, setBusy] = useState(false);

  if (status === 'checking' && !account) return <LoadingBar className="-mx-4 -mt-4" label="Checking …" />;

  if (account && status !== 'signed-out' && status !== 'unavailable') {
    return (
      <>
        <p>To share this trip, move it to your account. It is then kept on the trip server instead of only in this browser, and the people you invite can open it.</p>
        <Capsule
          variant="primary"
          className="mt-4"
          disabled={busy}
          icon={<CloudUpload aria-hidden />}
          onClick={async () => {
            setBusy(true);
            // Opening it from the account starts the screens afresh: this panel comes back for it.
            if (await moveTrip(state.trip.name)) useUi.getState().openPanel({ kind: 'share' });
            else setBusy(false);
          }}
        >
          Move to your account
        </Capsule>
      </>
    );
  }

  if (status === 'offline') {
    return (
      <Notice title="The trip server can't be reached." onRetry={() => void refreshAccount()}>
        Sharing goes through it. Try again once you are back online.
      </Notice>
    );
  }

  if (status === 'signed-out' && (google || dev)) {
    return (
      <>
        <p>Sharing works through accounts. Sign in, then move this trip to your account to invite people to it.</p>
        {google && <GoogleButton className="mt-4" onClick={() => signInWithGoogle()} />}
        {dev && (
          <div className="mt-4">
            <DevSignIn />
          </div>
        )}
      </>
    );
  }

  return (
    <>
      <p>Sharing isn't available at this address. This trip is kept in this browser only: save a copy as a file to pass it on.</p>
      <Capsule className="mt-4" icon={<Download aria-hidden />} onClick={() => downloadTrip(tripFileOf(state))}>
        Save a copy as a file
      </Capsule>
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// A shared trip

/** Who is on the trip (and, for the owner, who is invited), fetched again whenever it changes. */
function useMembers(id: Id): { data: MembersResponse | null; error: string; reload: () => void } {
  const changed = useLive((s) => s.members);
  const [data, setData] = useState<MembersResponse | null>(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let stale = false;
    api.members(id).then(
      (got) => {
        if (stale) return;
        setData(got);
        setError('');
      },
      (err: unknown) => {
        if (!stale) setError(messageOf(err, 'The people on this trip could not be fetched.'));
      },
    );
    return () => {
      stale = true;
    };
  }, [id, changed, tick]);
  return { data, error, reload: () => setTick((t) => t + 1) };
}

function ShareShared({ id, name, role }: { id: Id; name: string; role: Role }) {
  const liveYou = useLive((s) => s.you);
  const accountId = useAccount((s) => s.account?.id ?? null);
  const you = liveYou ?? accountId;
  const known = useLive((s) => s.members);
  // Who is here is only known while the connection is up.
  const live = useLive((s) => s.status === 'live');
  const here = useLive((s) => s.here);
  const { data, error: fetchError, reload } = useMembers(id);
  const [error, setError] = useState('');
  const [removing, setRemoving] = useState<Member | null>(null);
  const [leaving, setLeaving] = useState(false);
  const owner = role === 'owner';
  // Until the server answers (or with no connection), the people the live connection last named.
  const members = sortMembers(data?.members ?? known, you);
  const invites = data?.invites ?? [];

  /** Runs a change to who is on the trip, then shows the list as it now is, or what went wrong. */
  const run = async (what: () => Promise<unknown>, fallback: string) => {
    setError('');
    try {
      await what();
    } catch (err) {
      setError(messageOf(err, fallback));
    }
    reload();
  };

  return (
    <>
      {owner && <InviteForm id={id} onInvited={reload} />}

      <SectionHeading as="h4">People</SectionHeading>
      {fetchError && !data && known.length === 0 && <Notice title={fetchError} onRetry={reload} />}
      <ul className="m-0 list-none p-0" aria-label="People on this trip">
        {members.map((m) => (
          <Person key={m.id} member={m} you={m.id === you} here={live && here.includes(m.id)}>
            {owner && m.role !== 'owner' ? (
              <>
                <Select aria-label={`Role of ${m.name}`} value={m.role} onChange={(e) => void run(() => api.setRole(id, m.id, e.target.value as InviteRole), `${m.name}'s role could not be changed.`)}>
                  <option value="editor">{ROLE_LABEL.editor}</option>
                  <option value="viewer">{ROLE_LABEL.viewer}</option>
                </Select>
                <IconButton label={`Remove ${m.name}`} onClick={() => setRemoving(m)}>
                  <UserMinus aria-hidden />
                </IconButton>
              </>
            ) : (
              <span className="text-[13px] text-text-2">{ROLE_LABEL[m.role]}</span>
            )}
          </Person>
        ))}
      </ul>

      {owner && invites.length > 0 && (
        <>
          <SectionHeading as="h4">Invited</SectionHeading>
          <ul className="m-0 list-none p-0" aria-label="Invited">
            {invites.map((inv) => (
              <li key={inv.id} className="flex items-center gap-3 border-b border-dashed border-rule py-2 last:border-b-0">
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{inv.email}</span>
                  <span className="block text-[11.5px] text-text-2">Waits for them to sign in</span>
                </span>
                <span className="shrink-0 text-[13px] text-text-2">{ROLE_LABEL[inv.role]}</span>
                <IconButton label={`Cancel the invite for ${inv.email}`} onClick={() => void run(() => api.revokeInvite(id, inv.id), 'The invite could not be cancelled.')}>
                  <X aria-hidden />
                </IconButton>
              </li>
            ))}
          </ul>
        </>
      )}

      {error && <Notice title={error} className="mt-3" />}

      {!owner && (
        <>
          <p className="mt-4 text-text-2">Only the owner can invite people or change what they can do.</p>
          <Capsule variant="danger" className="mt-3" icon={<UserMinus aria-hidden />} onClick={() => setLeaving(true)}>
            Leave this trip
          </Capsule>
          <LeaveTrip open={leaving} id={id} name={name} onClose={() => setLeaving(false)} />
        </>
      )}

      <ConfirmDialog
        open={removing !== null}
        title={`Remove ${removing?.name ?? 'them'}?`}
        confirmLabel="Remove"
        onClose={() => setRemoving(null)}
        onConfirm={async () => {
          if (!removing) return;
          await api.removeMember(id, removing.id);
          reload();
        }}
      >
        <p>
          <span className="font-semibold">{removing?.name}</span> can no longer open {name}. You can invite them again later.
        </p>
      </ConfirmDialog>
    </>
  );
}

/** The owner first, then you, then everyone else by name. */
function sortMembers(members: readonly Member[], you: Id | null): Member[] {
  const rank = (m: Member) => (m.role === 'owner' ? 0 : m.id === you ? 1 : 2);
  return [...members].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

function Person({ member, you, here, children }: { member: Member; you: boolean; here: boolean; children: ReactNode }) {
  return (
    <li className="flex items-center gap-3 border-b border-dashed border-rule py-2 last:border-b-0">
      <Avatar name={member.name} paint={paintFor(member.id)} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="truncate font-medium">
            {member.name}
            {you && <span className="font-normal text-text-2"> (you)</span>}
          </span>
          {here && !you && <span className="feed-lamp" role="img" aria-label="Here now" title="Here now" />}
        </span>
        {member.email && <span className="block truncate text-[11.5px] text-text-2">{member.email}</span>}
      </span>
      <span className="flex shrink-0 items-center gap-2">{children}</span>
    </li>
  );
}

function InviteForm({ id, onInvited }: { id: Id; onInvited: () => void }) {
  const formId = useId();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<InviteRole>('editor');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const link = tripLink(id);

  const copy = async () => {
    if (await copyText(link)) notify({ text: 'Link copied.' });
    else notify({ text: 'The link could not be copied. Select it and copy it yourself.', tone: 'error' });
  };

  const invite = async () => {
    const to = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return setError('Type the email address they sign in to Google with.');
    setBusy(true);
    setError('');
    try {
      const got = await api.invite(id, to, role);
      setEmail('');
      notify(got.member ? { text: `${got.member.name} is on the trip now.` } : { text: `Invited ${to}. Send them the link.`, action: { label: 'Copy link', run: () => void copy() } });
      onInvited();
    } catch (err) {
      setError(messageOf(err, 'The invite could not be sent.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <form
        noValidate
        aria-labelledby={`${formId}-head`}
        onSubmit={(e) => {
          e.preventDefault();
          void invite();
        }}
      >
        <SectionHeading as="h4" id={`${formId}-head`}>
          Invite someone
        </SectionHeading>
        <label htmlFor={`${formId}-email`} className="text-[13px] text-text-2">
          Their email
        </label>
        <Field
          id={`${formId}-email`}
          type="email"
          autoComplete="off"
          className="mt-1 w-full"
          value={email}
          aria-invalid={error ? true : undefined}
          onChange={(e) => {
            setEmail(e.target.value);
            setError('');
          }}
          placeholder="someone@example.com"
        />
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Select aria-label="What they can do" value={role} onChange={(e) => setRole(e.target.value as InviteRole)}>
            <option value="editor">{ROLE_LABEL.editor}</option>
            <option value="viewer">{ROLE_LABEL.viewer}</option>
          </Select>
          <Capsule type="submit" variant="primary" disabled={busy} icon={<Plus aria-hidden />}>
            Invite
          </Capsule>
        </div>
        {error && <Notice title={error} className="mt-3" />}
        <p className="mt-3 text-[13px] text-text-2">They open the trip by signing in with Google as this email. Nothing is emailed to them, so send them the link yourself.</p>
      </form>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Field readOnly value={link} aria-label="Link to this trip" className="min-w-0 flex-1 basis-48 font-mono text-[12px]" onFocus={(e) => e.currentTarget.select()} />
        <Capsule icon={<Copy aria-hidden />} onClick={() => void copy()}>
          Copy link
        </Capsule>
      </div>
    </>
  );
}
