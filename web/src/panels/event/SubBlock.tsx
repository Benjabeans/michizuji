import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { ChevronDown, Plus } from 'lucide-react';
import { reducedMotion } from '../../ui/ExitGhost.tsx';

/** How long to wait for the fields to unfold (menu.css, 220 ms) when the browser doesn't say they have. */
const UNFOLD_MS = 400;

/** What one sub-block of a menu is: its name, what it reads when shut, and what opens under it. */
export interface Sub {
  /** "when", "booking": names it in the list of open ones, and in ids. */
  id: string;
  label: string;
  /** The readout on its face. Never changes when it opens. */
  face: ReactNode;
  /** Nothing is set in it: the face is a dashed "+ Label" that keeps its spot. */
  empty?: boolean;
  /** The fields. */
  body: ReactNode;
}

function Face({ sub, open, uid, onToggle }: { sub: Sub; open: boolean; uid: string; onToggle: () => void }) {
  return (
    <button type="button" className="sb-face" aria-expanded={open} aria-controls={`${uid}-${sub.id}`} onClick={onToggle}>
      {sub.empty ? (
        <>
          <span className="sr-only">{sub.label}, nothing set</span>
          <span className="sb-gh" aria-hidden>
            <Plus />
            {sub.label}
          </span>
        </>
      ) : (
        <>
          <span className="sb-lab">{sub.label}</span>
          <span className="sb-out">{sub.face}</span>
        </>
      )}
      <ChevronDown className="sb-car" aria-hidden />
    </button>
  );
}

/**
 * Scrolls the menu just enough to show `el`, as `scrollIntoView` with `block: 'nearest'` would:
 * its foot comes into view, and its head too when it is taller than the menu. Only the menu that
 * holds it moves. `scrollIntoView` moves every box around it as well, the page among them, and a
 * drawer taller than the menu then pushed the whole page up with no way to scroll it back.
 */
function reveal(el: HTMLElement, behavior: ScrollBehavior): void {
  let box = el.parentElement;
  while (box && !/^(auto|scroll)$/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
  if (!box) return;
  const r = el.getBoundingClientRect();
  const top = box.getBoundingClientRect().top + box.clientTop;
  const bottom = top + box.clientHeight;
  const by = r.top < top ? r.top - top : r.bottom > bottom ? Math.min(r.bottom - bottom, r.top - top) : 0;
  if (Math.abs(by) >= 1) box.scrollBy({ top: by, behavior });
}

/** The fields, unfolding downward: a grid row that grows from nothing, clipped as it goes. */
function Drop({ sub, open, uid }: { sub: Sub; open: boolean; uid: string }) {
  const ref = useRef<HTMLDivElement>(null);
  // Opened by the person where the menu has run out of room, the fields would unfold out of
  // sight under its foot: once they have unfolded, the menu scrolls just enough to show them.
  const was = useRef(open);
  useEffect(() => {
    const opened = open && !was.current;
    was.current = open;
    const el = ref.current;
    if (!opened || !el) return;
    const still = reducedMotion();
    let done = false;
    const show = () => {
      if (done) return;
      done = true;
      reveal(el, still ? 'auto' : 'smooth');
    };
    // When the unfolding has really ended, however tall the fields are: a timer alone can
    // fire a moment early, and the scroll then stops short by what was still to come.
    const onEnd = (e: TransitionEvent) => {
      if (e.target === el && e.propertyName === 'grid-template-rows') show();
    };
    el.addEventListener('transitionend', onEnd);
    const timer = setTimeout(show, still ? 0 : UNFOLD_MS);
    return () => {
      el.removeEventListener('transitionend', onEnd);
      clearTimeout(timer);
    };
  }, [open]);
  return (
    <div ref={ref} className="sb-drop" data-open={open || undefined}>
      <div className="sb-clip">
        <div id={`${uid}-${sub.id}`} role="group" aria-label={sub.label} className="sb-in">
          {sub.body}
        </div>
      </div>
    </div>
  );
}

/** A full-width sub-block that grows down in place. */
export function SubBlock({ sub, open, uid, onToggle }: { sub: Sub; open: boolean; uid: string; onToggle: () => void }) {
  return (
    <div className="sb" data-sb={sub.id} data-open={open || undefined} data-ghost={sub.empty || undefined}>
      <Face sub={sub} open={open} uid={uid} onToggle={onToggle} />
      <Drop sub={sub} open={open} uid={uid} />
    </div>
  );
}

/**
 * Two sub-blocks side by side as tiles. The fields of the one that is open drop down under the
 * row as a drawer of the full width, and its tile joins the drawer like a tab. One drawer a row.
 * Where one of the two is left out (a trip that may only be looked at shows only what is set),
 * the other takes the row as a full-width sub-block; with neither there is no row.
 */
export function SubPair({ subs, open, uid, onToggle }: { subs: readonly Sub[]; open: string | null; uid: string; onToggle: (id: string) => void }) {
  if (subs.length === 0) return null;
  if (subs.length === 1) {
    const only = subs[0]!;
    return <SubBlock sub={only} open={open === only.id} uid={uid} onToggle={() => onToggle(only.id)} />;
  }
  return (
    <div className="sb-row">
      <div className="sb-tiles">
        {subs.map((sub) => (
          <div key={sub.id} className="sb" data-sb={sub.id} data-open={open === sub.id || undefined} data-ghost={sub.empty || undefined}>
            <Face sub={sub} open={open === sub.id} uid={uid} onToggle={() => onToggle(sub.id)} />
          </div>
        ))}
      </div>
      {subs.map((sub) => (
        <Drop key={sub.id} sub={sub} open={open === sub.id} uid={uid} />
      ))}
    </div>
  );
}

/** A thin rule between two parts of a readout. */
export function Vr() {
  return <i className="sb-vr" aria-hidden />;
}
