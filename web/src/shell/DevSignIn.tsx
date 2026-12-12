import { useId, useState } from 'react';
import { LogIn } from 'lucide-react';
import { devSignIn } from '../store/account.ts';
import { Capsule, Field, Notice, SectionHeading } from '../ui/index.ts';
import { messageOf } from './people.ts';

/**
 * Signing in as anyone, with no Google: only when the server was started for local testing
 * (AUTH_DEV=1), so two people on one trip can be tried on one computer. Clearly not the real
 * thing, so no one takes it for it.
 */
export function DevSignIn({ onDone }: { onDone?: () => void }) {
  const id = useId();
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!/^[^\s@]+@[^\s@]+$/.test(email.trim())) return setError('Type an email address.');
    setBusy(true);
    setError('');
    try {
      await devSignIn(email.trim(), name.trim() || email.trim().split('@')[0]!);
      onDone?.();
    } catch (err) {
      setError(messageOf(err, 'Signing in did not work.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      noValidate
      aria-labelledby={`${id}-head`}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <SectionHeading as="h2" id={`${id}-head`}>
        Local testing
      </SectionHeading>
      <p className="text-[13px] text-text-2">This server is set up for testing on this computer: sign in as anyone, no Google.</p>
      <div className="mt-3 flex flex-col gap-2">
        <label className="flex flex-col gap-1 text-[13px] text-text-2" htmlFor={`${id}-email`}>
          Test email
          <Field id={`${id}-email`} type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="someone@example.com" />
        </label>
        <label className="flex flex-col gap-1 text-[13px] text-text-2" htmlFor={`${id}-name`}>
          Test name
          <Field id={`${id}-name`} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} placeholder="Someone" />
        </label>
      </div>
      {error && <Notice title={error} className="mt-3" />}
      <Capsule type="submit" className="mt-3" disabled={busy} icon={<LogIn aria-hidden />}>
        Sign in for testing
      </Capsule>
    </form>
  );
}
