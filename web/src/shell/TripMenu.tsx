import { useEffect, useId, useState, type ReactNode } from 'react';
import { CalendarPlus, ChevronDown, CloudUpload, Download, FolderOpen, Laptop, LogOut, Settings, Trash2, UserMinus, UserPlus } from 'lucide-react';
import type { TripState } from '@shared';
import { downloadCalendar, downloadTrip, pickTripFile } from '../lib/files.ts';
import { dateSpan } from '../plan/format.ts';
import { deleteSharedTrip, leaveSharedTrip, refreshTrips, useAccount } from '../store/account.ts';
import { moveToAccount, openSharedTrip } from '../store/live.ts';
import { notify } from '../store/notify.ts';
import { isLocalAway, peekLocal, tripFileOf, useTrip } from '../store/trip.ts';
import { useUi } from '../store/ui.ts';
import { ConfirmDialog, Menu, MenuDivider, MenuItem, dismissProblems } from '../ui/index.ts';
import { ROLE_LABEL, messageOf } from './people.ts';

/** Saves the plan as an .ics file, or says why it couldn't. Shared by the trip menu and the settings. */
export function exportCalendar(state: TripState): void {
  try {
    downloadCalendar(state, useUi.getState().clock);
  } catch {
    notify({ text: 'The plan could not be put into a calendar file. Check the trip’s time zone in its settings.', tone: 'error' });
  }
}

async function openAnother() {
  try {
    const file = await pickTripFile();
    if (!file) return;
    useTrip.getState().open(file);
    // A file that would not open before has been put right: what was wrong with it no longer is.
    dismissProblems();
  } catch (err) {
    notify({ text: err instanceof Error ? err.message : 'Could not open that file', tone: 'error' });
  }
}

let moving = false;

/**
 * Puts the trip of this browser in the signed-in person's account, so it can be shared, and
 * says so. Shared by the trip menu and the Share panel.
 */
export async function moveTrip(name: string): Promise<boolean> {
  if (moving) return false;
  moving = true;
  try {
    await moveToAccount();
    notify({ text: `${name} is now in your account, ready to share.`, action: { label: 'Share', run: () => useUi.getState().openPanel({ kind: 'share' }) } });
    void refreshTrips();
    return true;
  } catch (err) {
    notify({ text: `${name} could not be moved: ${messageOf(err, 'try again.')}`, tone: 'error' });
    return false;
  } finally {
    moving = false;
  }
}

/** True when this person could share a trip from here: there is a trip server and a way to be on it. */
export function useCanShare(): boolean {
  const role = useTrip((s) => s.role);
  return useAccount((s) => role !== null || (s.status !== 'unavailable' && s.status !== 'checking' && (s.account !== null || s.signIn.google || s.signIn.dev)));
}

/** Fetches the list of trips again when a list of them comes into view, so new shares show. */
function RefreshTrips() {
  useEffect(() => {
    void refreshTrips();
  }, []);
  return null;
}

/**
 * The trip's name in the header, as a menu: the person's other trips and the trip of this
 * browser to switch to, sharing, the trip's settings and file, and closing, leaving or deleting it.
 */
export function TripMenu({ state }: { state: TripState }) {
  const { trip } = state;
  const role = useTrip((s) => s.role);
  const signedIn = useAccount((s) => s.account !== null && s.status !== 'signed-out' && s.status !== 'unavailable');
  const trips = useAccount((s) => s.trips);
  const canShare = useCanShare();
  const [confirm, setConfirm] = useState<'leave' | 'delete' | null>(null);

  return (
    <>
      <Menu
        label={`Trip: ${trip.name}`}
        // The name gives way first when the header is short of room (a phone).
        buttonClassName="min-w-0"
        trigger={(open) => (
          <span className="strip-chip max-w-full" data-open={open || undefined}>
            <span className="truncate">{trip.name}</span>
            <ChevronDown aria-hidden />
          </span>
        )}
      >
        {(close) => {
          // Read as the menu opens, not on every change to the trip.
          const local = isLocalAway() ? peekLocal() : null;
          const listed = signedIn && trips !== null && trips.length > 0;
          return (
            <>
              {signedIn && <RefreshTrips />}
              {listed && (
                <MenuGroup label="Your trips">
                  {/* A long list scrolls inside the menu rather than running off the screen. */}
                  <div className="scroll-thin max-h-[min(40vh,264px)] overflow-y-auto">
                    {trips.map((t) => {
                      const here = role !== null && t.id === trip.id;
                      return (
                        <MenuItem
                          key={t.id}
                          current={here}
                          onClick={() => {
                            close();
                            if (!here) void openSharedTrip(t.id);
                          }}
                        >
                          <span className="min-w-0 flex-1 truncate">{t.name}</span>
                          <span className="ml-3 shrink-0 text-[11.5px] text-text-2">{ROLE_LABEL[t.role]}</span>
                        </MenuItem>
                      );
                    })}
                  </div>
                </MenuGroup>
              )}
              {local && (
                <MenuGroup label="On this device">
                  <MenuItem
                    onClick={() => {
                      close();
                      useTrip.getState().openLocal();
                    }}
                  >
                    <Laptop aria-hidden />
                    <span className="min-w-0 flex-1 truncate">{local.name}</span>
                    <span className="ml-3 shrink-0 text-[11.5px] text-text-2">{dateSpan(local.startDate, local.endDate)}</span>
                  </MenuItem>
                </MenuGroup>
              )}
              {(listed || local) && <MenuDivider />}
              {canShare && (
                <MenuItem
                  onClick={() => {
                    close();
                    useUi.getState().openPanel({ kind: 'share' });
                  }}
                >
                  <UserPlus aria-hidden />
                  Share…
                </MenuItem>
              )}
              {role === null && signedIn && (
                <MenuItem
                  onClick={() => {
                    close();
                    void moveTrip(trip.name);
                  }}
                >
                  <CloudUpload aria-hidden />
                  Move to your account
                </MenuItem>
              )}
              <MenuItem
                onClick={() => {
                  close();
                  useUi.getState().openPanel({ kind: 'settings' });
                }}
              >
                <Settings aria-hidden />
                Trip settings
              </MenuItem>
              <MenuItem
                onClick={() => {
                  close();
                  downloadTrip(tripFileOf(state));
                }}
              >
                <Download aria-hidden />
                Save a copy as a file
              </MenuItem>
              <MenuItem
                onClick={() => {
                  close();
                  exportCalendar(state);
                }}
              >
                <CalendarPlus aria-hidden />
                Export to a calendar (.ics)
              </MenuItem>
              <MenuDivider />
              <MenuItem
                onClick={() => {
                  close();
                  void openAnother();
                }}
              >
                <FolderOpen aria-hidden />
                Open a trip file
              </MenuItem>
              <MenuItem
                onClick={() => {
                  close();
                  useTrip.getState().close();
                }}
              >
                <LogOut aria-hidden />
                Close this trip
              </MenuItem>
              {role !== null && (
                <>
                  <MenuDivider />
                  <MenuItem
                    danger
                    onClick={() => {
                      close();
                      setConfirm(role === 'owner' ? 'delete' : 'leave');
                    }}
                  >
                    {role === 'owner' ? <Trash2 aria-hidden /> : <UserMinus aria-hidden />}
                    {role === 'owner' ? 'Delete this trip' : 'Leave this trip'}
                  </MenuItem>
                </>
              )}
            </>
          );
        }}
      </Menu>
      <LeaveTrip open={confirm === 'leave'} id={trip.id} name={trip.name} onClose={() => setConfirm(null)} />
      <DeleteTrip open={confirm === 'delete'} id={trip.id} name={trip.name} onClose={() => setConfirm(null)} />
    </>
  );
}

/** Items under a label. The label is not an item, so the arrow keys pass it by. */
function MenuGroup({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  return (
    // Wider than the menu's own least width, so a trip's name has room beside its role.
    <div role="group" aria-labelledby={id} className="w-72 max-w-[calc(100vw-32px)]">
      <p id={id} className="px-3 pt-2 pb-1 text-[11.5px] text-text-2">
        {label}
      </p>
      {children}
    </div>
  );
}

/** Asks before leaving a trip someone else shared. */
export function LeaveTrip({ open, id, name, onClose }: { open: boolean; id: string; name: string; onClose: () => void }) {
  return (
    <ConfirmDialog
      open={open}
      title="Leave this trip?"
      confirmLabel="Leave trip"
      onClose={onClose}
      onConfirm={async () => {
        await leaveSharedTrip(id);
        notify({ text: `You left ${name}.` });
      }}
    >
      <p>
        <span className="font-semibold">{name}</span> goes from your trips and from this browser. Its owner can invite you again.
      </p>
    </ConfirmDialog>
  );
}

/** Asks before deleting a trip for everyone on it. */
function DeleteTrip({ open, id, name, onClose }: { open: boolean; id: string; name: string; onClose: () => void }) {
  return (
    <ConfirmDialog
      open={open}
      title="Delete this trip?"
      confirmLabel="Delete trip"
      onClose={onClose}
      onConfirm={async () => {
        await deleteSharedTrip(id);
        notify({ text: `${name} was deleted.` });
      }}
    >
      <p>
        <span className="font-semibold">{name}</span> is deleted for everyone on it, and can't be brought back. To keep a copy, save it as a file first.
      </p>
    </ConfirmDialog>
  );
}
