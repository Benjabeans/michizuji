import { useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { formatTime, newId, parseTimeInput } from '@shared';
import type { Clock, DayPart, TripState } from '@shared';
import { notify } from '../../store/notify.ts';
import { useUi } from '../../store/ui.ts';
import { AttrRow, Capsule, Field, IconButton, SectionHeading, Switch, SwitchBank, Tooltip } from '../../ui/index.ts';
import { eventsUnderPart, plural } from './derive.ts';
import { BoundText, Line, useDraft, useRequired } from './fields.tsx';
import { nextPartStart } from './parse.ts';
import { notifyUndoable, patchTrip, setParts } from '../../store/actions.ts';
import { useCanEdit } from '../../store/live.ts';

/** The switch for grouping by parts, and the list of parts in start order. On a trip that may only be looked at, to read. */
export function PartsSection({ state }: { state: TripState }) {
  const { parts, usesParts } = state.trip;
  const canEdit = useCanEdit();
  const clock = useUi((s) => s.clock);
  const addRef = useRef<HTMLButtonElement>(null);
  const [fresh, setFresh] = useState<string | null>(null);

  const add = () => {
    const part: DayPart = { id: newId('part'), name: 'New part', from: nextPartStart(parts) };
    if (setParts([...parts, part], 'Add a part')) setFresh(part.id);
  };
  const remove = (part: DayPart) => {
    const n = eventsUnderPart(state, part.id);
    if (!setParts(parts.filter((p) => p.id !== part.id), 'Remove a part')) return;
    notifyUndoable(n ? `Removed ${part.name}. ${plural(n, 'event')} ${n === 1 ? 'is' : 'are'} now any time.` : `Removed ${part.name}.`, state, 'Restore a part');
    addRef.current?.focus();
  };

  if (!canEdit) {
    return (
      <>
        <SectionHeading>Parts of the day</SectionHeading>
        <p className="text-text-2">{usesParts && parts.length > 0 ? 'Each day is grouped by these parts.' : 'Each day shows as one plain list.'}</p>
        {usesParts && parts.length > 0 && (
          <ul className="mt-2" aria-label="Parts, in start order">
            {parts.map((part, i) => (
              <li key={part.id}>
                <AttrRow label={part.name || `Part ${i + 1}`} last={i === parts.length - 1}>
                  from {formatTime(part.from, clock)}
                </AttrRow>
              </li>
            ))}
          </ul>
        )}
      </>
    );
  }

  return (
    <>
      <SectionHeading>Parts of the day</SectionHeading>
      <SwitchBank label="Parts of the day">
        <Switch on={usesParts} onClick={() => patchTrip({ usesParts: !usesParts })}>
          Group each day by parts
        </Switch>
      </SwitchBank>
      {!usesParts && <Line>Each day shows as one plain list. The parts below are kept for when you turn this back on.</Line>}
      <ul className="mt-2" aria-label="Parts, in start order">
        {parts.map((part, i) => (
          <PartRow key={part.id} part={part} index={i} parts={parts} clock={clock} under={eventsUnderPart(state, part.id)} fresh={fresh === part.id} onRemove={() => remove(part)} />
        ))}
      </ul>
      <Capsule ref={addRef} className="mt-3" icon={<Plus />} onClick={add}>
        Add a part
      </Capsule>
      <Line className="!mt-2">An event with a fixed time is listed under the last part that has started.</Line>
    </>
  );
}

function PartRow({
  part,
  index,
  parts,
  clock,
  under,
  fresh,
  onRemove,
}: {
  part: DayPart;
  index: number;
  parts: DayPart[];
  clock: Clock;
  under: number;
  fresh: boolean;
  onRemove: () => void;
}) {
  const name = useRequired();
  const label = part.name || `Part ${index + 1}`;
  const time = useDraft<number>({
    shown: formatTime(part.from, clock),
    read: (text) => {
      const t = parseTimeInput(text);
      if (!t || t.end !== null) return { ok: false, error: 'Use one time, such as 15:30 or 3:30pm.' };
      const taken = parts.find((p) => p.id !== part.id && p.from === t.start);
      if (taken) return { ok: false, error: `${taken.name} already starts at ${formatTime(t.start, clock)}.` };
      return { ok: true, value: t.start };
    },
    commit: (from) => setParts(parts.map((p) => (p.id === part.id ? { ...p, from } : p)), 'Change when a part starts'),
  });
  const removeButton = (
    <IconButton label={`Remove ${label}`} title={under ? undefined : `Remove ${label}`} size={26} onClick={onRemove}>
      <X />
    </IconButton>
  );

  return (
    <li className="rule-dash py-1.5">
      <div className="flex items-center gap-2">
        <BoundText
          aria-label={`Name of part ${index + 1}`}
          value={part.name}
          onValue={(v) => setParts(parts.map((p) => (p.id === part.id ? { ...p, name: v } : p)), 'Rename a part', `part:${part.id}:name`)}
          {...name.bind}
          autoFocus={fresh}
          onFocus={fresh ? (e) => e.currentTarget.select() : undefined}
          className="w-0 flex-1"
        />
        <span className="shrink-0 text-text-2" aria-hidden>
          from
        </span>
        <Field aria-label={`${label} starts from`} display {...time.input} autoComplete="off" className="w-[92px] shrink-0" />
        {under ? (
          <Tooltip content={`${plural(under, 'event')} under ${label} will become any time.`}>{removeButton}</Tooltip>
        ) : (
          removeButton
        )}
      </div>
      {name.blank && (
        <Line tone="error" id={name.errorId}>
          Give the part a name.
        </Line>
      )}
      {time.error && (
        <Line tone="error" id={time.errorId}>
          {time.error}
        </Line>
      )}
    </li>
  );
}
