/**
 * What the page does once, as it loads, before the first render: opens the shared trip that
 * was open last (or the one the address names), and asks the server who is signed in.
 */
import { readSignInResult, refreshAccount } from './account.ts';
import { openSharedTrip } from './live.ts';
import { firstOpen } from './trip.ts';

export function boot(): void {
  readSignInResult();
  if (firstOpen.kind === 'shared') void openSharedTrip(firstOpen.id);
  void refreshAccount();
}
