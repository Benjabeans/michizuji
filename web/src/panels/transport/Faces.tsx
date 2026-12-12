/**
 * What the transport menu's sub-blocks read when shut (their faces), and its notes. A face
 * never changes when its sub-block opens.
 */
import { useLayoutEffect, useRef } from 'react';
import { dayOverflow, formatDuration, formatKm, formatTime } from '@shared';
import type { Clock } from '@shared';
import { Chain, Strip } from '../../routes/Chain.tsx';
import { useCanEdit } from '../../store/live.ts';
import { TextArea } from '../../ui/index.ts';
import { ReadNotes } from '../event/bits.tsx';
import { Vr } from '../event/SubBlock.tsx';
import type { Way } from './menu.ts';

/**
 * How the stretch is covered, read the way the plan's block reads it: when it leaves in large
 * type, when it gets in and how long it takes, then what is ridden (the chain, and the route to
 * scale) or the words typed for it.
 */
export function RouteFace({ way, clock }: { way: Way; clock: Clock }) {
  const lengthOf = (lead: boolean) => (way.length === null ? null : way.rough ? `${lead ? 'About' : 'about'} ${formatDuration(way.length)}` : formatDuration(way.length));
  const length = lengthOf(false);
  // Typed by hand, or a kept route given words of its own: the words say what it is.
  const named = way.title !== '' || !way.legs;
  const name = way.title || 'Your own way';
  const over = way.end !== null ? dayOverflow(way.end) : 0;
  const ridden = way.legs && (
    <>
      <span className="sb-wide">
        <Chain legs={way.legs} />
      </span>
      <span className="sb-wide tp-face-strip">
        <Strip legs={way.legs} />
      </span>
    </>
  );
  const late = (way.late > 0 || way.early > 0) && (
    <span className="sb-wide">
      <span className="tag" data-kind="warning">
        {way.late > 0 ? `Arrives ${formatDuration(way.late)} late` : `Leaves ${formatDuration(way.early)} early`}
      </span>
    </span>
  );

  if (way.start !== null) {
    return (
      <>
        <span className="sb-big">{formatTime(way.start, clock)}</span>
        {way.end !== null && (
          <span className="sb-sm">
            &nbsp;to {formatTime(way.end, clock)}
            {over > 0 && <sup className="cal-plus">+{over}</sup>}
          </span>
        )}
        {length && (
          <>
            <Vr />
            <span>{length}</span>
          </>
        )}
        {named && <span className="sb-wide tp-face-name">{name}</span>}
        {ridden}
        {late}
      </>
    );
  }
  return (
    <>
      {named ? (
        <span className="sb-big">{name}</span>
      ) : (
        length && <span className="sb-big">{lengthOf(true)}</span>
      )}
      {named && length && (
        <>
          <Vr />
          <span>{length}</span>
        </>
      )}
      {ridden}
    </>
  );
}

/** A stretch with nothing saved and no way found to show: how far it is, and why there is nothing. */
export function NothingFace({ km, text }: { km: number; text: string }) {
  return (
    <>
      <span className="sb-big">{formatKm(km)}</span>
      <Vr />
      <span className="sb-sm">{text}</span>
    </>
  );
}

/** The first two lines of the notes. */
export function NotesFace({ notes }: { notes: string }) {
  return notes.trim() ? <span className="sb-clamp">{notes.trim()}</span> : null;
}

type NotesFieldProps = { notes: string; open: boolean; onChange: (notes: string) => void };

/** Free notes, in a box that grows with what is written. On a trip that may only be looked at, to read. */
export function NotesField(props: NotesFieldProps) {
  return useCanEdit() ? <NotesBox {...props} /> : <ReadNotes text={props.notes} />;
}

function NotesBox({ notes, open, onChange }: NotesFieldProps) {
  const ref = useRef<HTMLTextAreaElement>(null);
  // Sized again when it opens: shut, it has no height to measure.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    // scrollHeight leaves out the 1px border top and bottom.
    el.style.height = `${Math.max(64, el.scrollHeight + 2)}px`;
  }, [notes, open]);
  return (
    <div className="pt-2 pb-1">
      <TextArea
        ref={ref}
        aria-label="Notes"
        placeholder="Anything worth remembering"
        className="block w-full resize-none overflow-hidden py-1.5"
        value={notes}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}
