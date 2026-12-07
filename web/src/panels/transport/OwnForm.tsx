/**
 * "Your own": transport typed by hand, for what no timetable knows (a taxi, a rental car, a
 * hotel shuttle, a flight) or what is simply already decided. A name, when it leaves and
 * arrives or about how long it takes. The first thing typed saves it.
 */
import { formatDuration, formatTime, ownTransport, transportLength } from '@shared';
import type { HopOwner, Transport } from '@shared';
import { patchTransport } from '../../store/actions.ts';
import { useUi } from '../../store/ui.ts';
import { Chip, Field } from '../../ui/index.ts';
import { DraftInput, FieldError, Hint, Row } from '../event/bits.tsx';
import { readClockTime, readDuration, readEnd } from '../event/parse.ts';
import { useDraft } from '../event/useDraft.ts';

const START_ERROR = 'Type one time, such as "9", "9:30" or "5pm".';
const END_ERROR = 'Type one time after it leaves, such as "10:15".';
const LENGTH_ERROR = 'Type a length such as "45 min", "1 h 30" or "1:30".';
const KINDS = ['Taxi', 'Car', 'Shuttle', 'Train', 'Flight', 'Ferry'];

export function OwnForm({ owner, transport, uid }: { owner: HopOwner; transport: Transport | null; uid: string }) {
  const clock = useUi((s) => s.clock);
  // What the form shows: the saved one when it was typed by hand, else a blank one that keeps
  // the times of the route it would replace.
  const own: Transport = transport?.kind === 'own' ? transport : { ...ownTransport(''), start: transport?.start ?? null, end: transport?.end ?? null };
  const replaces = transport?.kind === 'route';
  const save = (patch: Partial<Transport>, field?: string) => patchTransport(owner, { ...own, cost: transport?.cost ?? null, booking: transport?.booking ?? own.booking, notes: transport?.notes ?? '', ...patch, kind: 'own', route: null }, field);

  const start = useDraft(own.start !== null ? formatTime(own.start, clock) : '', (text) => {
    const r = readClockTime(text);
    if (!r.ok) return START_ERROR;
    // The end keeps its place when it is still after the start.
    save({ start: r.value, end: r.value !== null && own.end !== null && own.end > r.value ? own.end : null });
    return null;
  });
  const end = useDraft(own.end !== null ? formatTime(own.end, clock) : '', (text) => {
    if (own.start === null) return null;
    const r = readEnd(text, own.start);
    if (!r.ok) return END_ERROR;
    save({ end: r.value });
    return null;
  });
  const length = transportLength(own);
  const takes = useDraft(own.estMin !== null ? formatDuration(own.estMin) : '', (text) => {
    const r = readDuration(text);
    if (!r.ok) return LENGTH_ERROR;
    save({ estMin: r.value });
    return null;
  });
  const id = (s: string) => `${uid}-own-${s}`;
  const timeWidth = clock === '12' ? 'w-[96px]' : 'w-[76px]';

  return (
    <div className="mt-2">
      <Row label="What" labelFor={id('title')} grow>
        <Field id={id('title')} className="w-full text-left" autoComplete="off" placeholder="Taxi, rental car, flight …" value={own.title} onChange={(e) => save({ title: e.target.value }, 'title')} />
      </Row>
      <div className="flex flex-wrap justify-end gap-1.5 py-1.5" role="group" aria-label="Common kinds">
        {KINDS.map((kind) => (
          <Chip key={kind} on={own.title === kind} onClick={() => save({ title: own.title === kind ? '' : kind })}>
            {kind}
          </Chip>
        ))}
      </div>
      <Row label="Leaves" labelFor={id('start')}>
        <DraftInput id={id('start')} display draft={start} errorId={id('start-err')} className={timeWidth} />
      </Row>
      <FieldError id={id('start-err')} error={start.error} />
      <Row label="Arrives" labelFor={id('end')}>
        <DraftInput id={id('end')} display draft={end} errorId={id('end-err')} disabled={own.start === null} className={timeWidth} />
      </Row>
      <FieldError id={id('end-err')} error={end.error} />
      <Row label="Takes" labelFor={id('takes')} last>
        {own.start !== null && own.end !== null && length !== null ? (
          <span id={id('takes')}>{formatDuration(length)}</span>
        ) : (
          <DraftInput id={id('takes')} draft={takes} errorId={id('takes-err')} placeholder="about" className="w-[96px]" />
        )}
      </Row>
      <FieldError id={id('takes-err')} error={takes.error} />
      {replaces ? (
        <Hint>Anything typed here takes the place of the route that is kept now.</Hint>
      ) : (
        !transport && <Hint>Nothing is saved until something is typed. Times are optional: a name alone says how you get there.</Hint>
      )}
    </div>
  );
}
