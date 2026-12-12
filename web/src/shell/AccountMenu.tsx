import { useState } from 'react';
import { LogIn, LogOut } from 'lucide-react';
import { signInWithGoogle, signOut, useAccount } from '../store/account.ts';
import { notify } from '../store/notify.ts';
import { Avatar, Capsule, Dialog, IconButton, Menu, MenuDivider, MenuItem } from '../ui/index.ts';
import { DevSignIn } from './DevSignIn.tsx';
import { paintFor } from './people.ts';

/** True when the header shows a "Sign in" of its own (so the live status needs none). */
export function useOffersSignIn(): boolean {
  return useAccount((s) => s.status === 'signed-out' && (s.signIn.google || s.signIn.dev));
}

/** True when the header shows the account control: someone signed in, or a way to sign in. */
export function useAccountShown(): boolean {
  return useAccount((s) => s.status !== 'unavailable' && ((s.account !== null && s.status !== 'signed-out') || (s.status === 'signed-out' && (s.signIn.google || s.signIn.dev))));
}

/**
 * The person on the right of the header: their avatar, opening a menu with their name, email
 * and "Sign out"; or "Sign in" when no one is. Nothing at all where there is no trip server, or
 * no way to sign in. With no connection the account last known still shows, a little dimmed.
 */
export function AccountControl() {
  const status = useAccount((s) => s.status);
  const account = useAccount((s) => s.account);
  const google = useAccount((s) => s.signIn.google);
  const dev = useAccount((s) => s.signIn.dev);

  if (status === 'unavailable') return null;
  if (account && status !== 'signed-out') return <AccountMenu name={account.name} email={account.email} id={account.id} offline={status === 'offline'} />;
  if (status !== 'signed-out') return null;
  if (google) return <SignInButton onClick={() => signInWithGoogle()} />;
  if (dev) return <DevSignInButton />;
  return null;
}

/** "Sign in": a capsule on the strip, or a round button on a phone, where the header has no room for words. */
function SignInButton({ onClick }: { onClick: () => void }) {
  return (
    <>
      <Capsule variant="strip" icon={null} className="max-sm:hidden" onClick={onClick}>
        Sign in
      </Capsule>
      <IconButton label="Sign in" tone="strip" className="sm:hidden" onClick={onClick}>
        <LogIn aria-hidden />
      </IconButton>
    </>
  );
}

/** With only local testing offered: "Sign in" opens the test form in a dialog. */
function DevSignInButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <SignInButton onClick={() => setOpen(true)} />
      <Dialog open={open} title="Sign in" onClose={() => setOpen(false)}>
        <DevSignIn onDone={() => setOpen(false)} />
      </Dialog>
    </>
  );
}

function AccountMenu({ id, name, email, offline }: { id: string; name: string; email: string; offline: boolean }) {
  return (
    <Menu
      label={offline ? `Account: ${name}, offline` : `Account: ${name}`}
      align="right"
      buttonClassName="tap grid size-[30px] place-items-center"
      trigger={() => <Avatar name={name} paint={paintFor(id)} className={offline ? 'opacity-50' : ''} />}
    >
      {(close) => (
        <>
          <div className="max-w-72 px-3 pt-1.5 pb-2">
            <p className="truncate text-[13px] font-semibold">{name}</p>
            <p className="truncate text-[12px] text-text-2">{email}</p>
            {offline && <p className="mt-1.5 text-[12px] text-text-2">Offline. Showing what was known last time.</p>}
          </div>
          <MenuDivider />
          <MenuItem
            onClick={() => {
              close();
              void signOut().then(() => notify({ text: 'Signed out.' }));
            }}
          >
            <LogOut aria-hidden />
            Sign out
          </MenuItem>
        </>
      )}
    </Menu>
  );
}
