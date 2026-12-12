import { useLayoutEffect, useRef } from 'react';
import type { TripEvent } from '@shared';
import { patchEvent } from '../../store/actions.ts';
import { useCanEdit } from '../../store/live.ts';
import { Field, TextArea } from '../../ui/index.ts';
import { ReadLink, ReadNotes, ReadRows, Row, hostOf } from './bits.tsx';
import { webUrl } from './parse.ts';

/** Notes, at a glance: the first two lines, and where the link goes. */
export function NotesFace({ ev }: { ev: TripEvent }) {
  const href = webUrl(ev.url);
  return (
    <>
      {ev.notes.trim() && <span className="sb-clamp">{ev.notes.trim()}</span>}
      {ev.url.trim() && <span className={`sb-sm ${ev.notes.trim() ? 'sb-wide' : ''} truncate`}>Link: {href ? hostOf(href) : ev.url.trim()}</span>}
    </>
  );
}

/** Free notes, in a box that grows with what is written, and a link to keep with them. On a trip that may only be looked at, the same to read. */
export function NotesFields(props: { ev: TripEvent; uid: string; open: boolean }) {
  if (useCanEdit()) return <NotesEdit {...props} />;
  const { ev } = props;
  return (
    <>
      {ev.notes.trim() && <ReadNotes text={ev.notes} className={ev.url.trim() ? 'rule-dash' : ''} />}
      <ReadRows rows={[['Link', ev.url.trim() && <ReadLink url={ev.url} />]]} />
    </>
  );
}

function NotesEdit({ ev, uid, open }: { ev: TripEvent; uid: string; open: boolean }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  // Sized again when it opens: shut, it has no height to measure.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    // scrollHeight leaves out the 1px border top and bottom.
    el.style.height = `${Math.max(64, el.scrollHeight + 2)}px`;
  }, [ev.notes, open]);
  const href = webUrl(ev.url);

  return (
    <>
      <div className="rule-dash pt-1.5 pb-2">
        <TextArea
          ref={ref}
          aria-label="Notes"
          placeholder="Anything worth remembering"
          className="block w-full resize-none overflow-hidden py-1.5"
          value={ev.notes}
          onChange={(e) => patchEvent(ev.id, { notes: e.target.value }, 'notes')}
        />
      </div>
      <Row label="Link" labelFor={`${uid}-url`} grow last>
        <Field
          id={`${uid}-url`}
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          className="w-full text-left"
          value={ev.url}
          onChange={(e) => patchEvent(ev.id, { url: e.target.value }, 'url')}
        />
        {href && (
          <a className="link shrink-0" href={href} target="_blank" rel="noopener">
            Open<span className="sr-only"> the link</span>
          </a>
        )}
      </Row>
    </>
  );
}
