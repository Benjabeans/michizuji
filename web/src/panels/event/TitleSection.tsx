import { useCallback, useEffect, useRef, useState } from 'react';
import { Pencil } from 'lucide-react';
import { UNTITLED, faceOf, isBackup, partOf } from '@shared';
import type { TripEvent, TripState } from '@shared';
import { longDay } from '../../plan/format.ts';
import { patchEvent } from '../../store/actions.ts';
import { useCanEdit } from '../../store/live.ts';
import { Field, Select, Stamp } from '../../ui/index.ts';
import { Swatch } from './bits.tsx';

/**
 * The menu's title block. A block is called by its place: the place's name is the title, with
 * its name in local script under it, and the category and a few words of the person's own are
 * set on the line below. With no place the words are the title, typed in place. On a trip that
 * may only be looked at, all of it is text.
 */
export function TitleBlock({ state, ev, titleId, uid }: { state: TripState; ev: TripEvent; titleId: string; uid: string }) {
  const canEdit = useCanEdit();
  const face = faceOf(state, ev);
  const backup = isBackup(state, ev);
  const main = backup ? state.events[ev.backupOf!] : undefined;
  const { usesParts, parts, categories } = state.trip;
  const part = partOf(state, main ?? ev)?.name ?? (usesParts && parts.length > 0 ? 'Any time' : null);
  const day = longDay((main ?? ev).date);
  // A new block arrives with nothing to call it by, so its menu starts in the words. Only as it
  // opens: a block that loses its place later keeps the focus where the person is working.
  const [fresh, setFresh] = useState(() => ev.title === '' && !ev.placeId);
  useEffect(() => setFresh(false), []);
  // The words have a field in either layout, and a block's place can get its name while the
  // person types in them (it is looked up after a block is added on the map). The focus, and
  // the caret, go across to the field that takes over.
  const caret = useRef<{ start: number | null; end: number | null } | null>(null);
  const words = useCallback((el: HTMLInputElement) => {
    const was = caret.current;
    caret.current = null;
    if (was && document.activeElement !== el) {
      el.focus();
      el.setSelectionRange(was.start, was.end);
    }
    return () => {
      if (document.activeElement === el) caret.current = { start: el.selectionStart, end: el.selectionEnd };
    };
  }, []);

  const paint = categories.find((c) => c.id === ev.categoryId);
  const category = !canEdit ? (
    <span className="inline-flex items-center gap-2">
      {paint ? <Swatch paint={paint.paint} /> : <span className="inline-block size-2.5 shrink-0 border border-dashed border-rule-strong" aria-hidden />}
      {paint?.name ?? 'No category'}
    </span>
  ) : (
    <Select aria-label="Category" value={ev.categoryId ?? ''} onChange={(e) => patchEvent(ev.id, { categoryId: e.target.value || null })}>
      {categories.map((c) => (
        <option key={c.id} value={c.id}>
          <span className="inline-flex items-center gap-2">
            <Swatch paint={c.paint} />
            {c.name}
          </span>
        </option>
      ))}
      <option value="">
        <span className="inline-flex items-center gap-2 text-text-2">
          <span className="inline-block size-2.5 shrink-0 border border-dashed border-rule-strong" aria-hidden />
          No category
        </span>
      </option>
    </Select>
  );

  return (
    <div className="menu-head">
      <p className="menu-crumb">
        {part ? `${day} / ${part}` : day}
        {backup && <Stamp kind="tentative">Backup</Stamp>}
      </p>
      {!canEdit ? (
        <>
          <h3 id={titleId} className="menu-title">
            {face.title || UNTITLED}
          </h3>
          {face.local && (
            <p className="menu-local" lang="ja">
              {face.local}
            </p>
          )}
          <div className="menu-what">
            {category}
            {face.by === 'place' ? (
              ev.title.trim() && <span className="min-w-0 border-l border-rule pl-2 [overflow-wrap:anywhere]">{ev.title}</span>
            ) : (
              <span className="pl-1 text-text-2">{face.place ? 'Its place has no name yet' : 'No place yet'}</span>
            )}
          </div>
        </>
      ) : face.by === 'place' ? (
        <>
          <h3 id={titleId} className="menu-title">
            {face.title}
          </h3>
          {face.local && (
            <p className="menu-local" lang="ja">
              {face.local}
            </p>
          )}
          <div className="menu-what">
            {category}
            <Field
              ref={words}
              id={`${uid}-words`}
              aria-label="A few words"
              placeholder="Add a few words"
              className="text-left"
              autoComplete="off"
              value={ev.title}
              onChange={(e) => patchEvent(ev.id, { title: e.target.value }, 'title')}
            />
          </div>
        </>
      ) : (
        <>
          <h3 id={titleId} className="sr-only">
            {face.title || UNTITLED}
          </h3>
          <label className="menu-words">
            <input
              ref={words}
              id={`${uid}-words`}
              aria-label="A few words"
              placeholder={face.category?.name ?? UNTITLED}
              autoComplete="off"
              autoFocus={fresh}
              value={ev.title}
              onChange={(e) => patchEvent(ev.id, { title: e.target.value }, 'title')}
            />
            <span className="menu-pen" aria-hidden>
              <Pencil />
            </span>
          </label>
          <div className="menu-what">
            {category}
            <span className="pl-1 text-text-2">{face.place ? 'Its place has no name yet' : 'No place yet'}</span>
          </div>
        </>
      )}
    </div>
  );
}
