import { Check, Plus } from 'lucide-react';
import { buildDay, compareKeys, formatTime, isBackup, nameOf } from '@shared';
import type { TripEvent, TripState } from '@shared';
import { addBackup, setBackupOf, useBackup } from '../../store/actions.ts';
import { useCanEdit } from '../../store/live.ts';
import { useUi } from '../../store/ui.ts';
import { Capsule, Select, TextButton } from '../../ui/index.ts';
import { Row } from './bits.tsx';

const open = (id: string) => useUi.getState().openPanel({ kind: 'event', id });

/** A main event's backups, in order. */
export function backupsOf(state: TripState, ev: TripEvent): TripEvent[] {
  return Object.values(state.events)
    .filter((e) => e.backupOf === ev.id && isBackup(state, e))
    .sort((a, b) => compareKeys(a.pos, b.pos) || compareKeys(a.id, b.id));
}

/** Backup, at a glance: what stands in for this, or what this stands in for. */
export function BackupFace({ state, ev }: { state: TripState; ev: TripEvent }) {
  if (isBackup(state, ev)) {
    return (
      <>
        <span className="sb-sm">For&nbsp;</span>
        <span className="min-w-0 [overflow-wrap:anywhere]">{nameOf(state, state.events[ev.backupOf!]!)}</span>
      </>
    );
  }
  const backups = backupsOf(state, ev);
  return (
    <>
      <span className="sb-sm">Or&nbsp;</span>
      <span className="min-w-0 [overflow-wrap:anywhere]">{backups[0] ? nameOf(state, backups[0]) : ''}</span>
      {backups.length > 1 && <span className="sb-sm sb-wide">and {backups.length - 1} more</span>}
    </>
  );
}

/**
 * A main event's backups and how to add one; for a backup, what it stands in for. On a trip that
 * may only be looked at, each opens to be read, and nothing is swapped or added.
 */
export function BackupFields({ state, ev, uid }: { state: TripState; ev: TripEvent; uid: string }) {
  return isBackup(state, ev) ? <ForBackup state={state} ev={ev} /> : <ForMain state={state} ev={ev} uid={uid} />;
}

function ForBackup({ state, ev }: { state: TripState; ev: TripEvent }) {
  const canEdit = useCanEdit();
  const main = state.events[ev.backupOf!]!;
  return (
    <>
      <Row label="Backup for" last={!canEdit}>
        <TextButton className="min-w-0 text-right" onClick={() => open(main.id)}>
          <span className="truncate">{nameOf(state, main)}</span>
        </TextButton>
      </Row>
      {canEdit && (
        <div className="flex flex-wrap gap-2 pt-3 pb-1.5">
          <Capsule icon={<Check />} onClick={() => useBackup(ev.id)}>
            Use this one
          </Capsule>
          <Capsule onClick={() => setBackupOf(ev.id, null)}>Make it its own event</Capsule>
        </div>
      )}
    </>
  );
}

function ForMain({ state, ev, uid }: { state: TripState; ev: TripEvent; uid: string }) {
  const canEdit = useCanEdit();
  const clock = useUi((s) => s.clock);
  const backups = backupsOf(state, ev);
  // The other main events of the day, in day order.
  const mains = buildDay(state, ev.date)
    .rows.flatMap((r) => (r.kind === 'event' && r.main === null && r.event.id !== ev.id ? [r.event] : []));

  return (
    <>
      {backups.map((b, i) => (
        <div key={b.id} className={`flex min-h-8 items-center justify-between gap-4 py-1.5 ${canEdit || i < backups.length - 1 ? 'rule-dash' : ''}`}>
          <TextButton className="min-w-0" onClick={() => open(b.id)}>
            <span className="sr-only">Backup: </span>
            <span className="truncate">{nameOf(state, b)}</span>
          </TextButton>
          {canEdit && (
            <Capsule icon={<Check />} onClick={() => useBackup(b.id)} aria-label={`Use ${nameOf(state, b)} instead`}>
              Use this one
            </Capsule>
          )}
        </div>
      ))}
      {canEdit && (
        <>
          <Row label="If this falls through" last={mains.length === 0}>
            <TextButton onClick={() => addBackup(ev.id)}>
              <Plus className="size-3.5" aria-hidden />
              {backups.length > 0 ? 'Add another backup' : 'Add a backup'}
            </TextButton>
          </Row>
          {mains.length > 0 && (
            <Row label="Make this a backup of" labelFor={`${uid}-backup-of`} wrap last>
              <Select id={`${uid}-backup-of`} className="max-w-full min-w-0 shrink!" value="" onChange={(e) => e.target.value && setBackupOf(ev.id, e.target.value)}>
                <option value="">Not a backup</option>
                {mains.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.start !== null ? `${formatTime(m.start, clock)} ` : ''}
                    {nameOf(state, m)}
                  </option>
                ))}
              </Select>
            </Row>
          )}
        </>
      )}
    </>
  );
}
