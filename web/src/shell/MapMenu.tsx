import { useState } from 'react';
import { ArrowUpRight, ChevronLeft, ChevronRight, Copy } from 'lucide-react';
import { ContextMenu, MenuDivider, MenuItem, MenuLink } from '../ui/index.ts';
import type { MenuAction, MenuModel, MenuRow } from './mapMenu.ts';

/** The words of a row, and what goes at its far end: a second, quieter line of text, then a mark. */
function RowText({ label, note, mark }: { label: string; note?: string; mark?: React.ReactNode }) {
  return (
    <>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {note && <span className="max-w-32 min-w-0 shrink-[2] truncate text-[11.5px] text-text-2">{note}</span>}
      {mark}
    </>
  );
}

/**
 * The map's right-click menu: the rows `mapMenu` worked out, at the point that was clicked.
 * A row with more behind it (the days, or the stops one pin stands for) swaps the list for
 * that one, with a way back at the top; the right and left arrow keys step in and back too.
 * Choosing a row hands its action to `onAct` and closes the menu.
 */
export function MapMenu({
  model,
  at,
  gap,
  keys,
  returnTo,
  onAct,
  onClose,
}: {
  /** Asked for with the keyboard. */
  keys?: boolean;
  model: MenuModel;
  at: { x: number; y: number };
  /** How far the menu keeps from the point: the bare map has its spot marked there. */
  gap?: number;
  returnTo: HTMLElement | null;
  onAct: (action: MenuAction) => void;
  onClose: () => void;
}) {
  // The rows stepped into, by key. A step that is no longer there (the trip changed) is where the path ends.
  const [path, setPath] = useState<string[]>([]);
  let view = model;
  let depth = 0;
  for (const key of path) {
    const row = view.rows.find((r) => r.kind === 'more' && r.key === key);
    if (!row || row.kind !== 'more') break;
    view = row.menu;
    depth += 1;
  }
  const stepIn = (key: string) => setPath([...path.slice(0, depth), key]);
  const stepBack = () => setPath(path.slice(0, depth - 1));
  const act = (action: MenuAction) => {
    onAct(action);
    onClose();
  };

  const row = (r: MenuRow, i: number) => {
    if (r.kind === 'rule') return <MenuDivider key={`rule${i}`} />;
    if (r.kind === 'link') {
      return (
        <MenuLink key={r.key} href={r.href} onClick={onClose}>
          <RowText label={r.label} mark={<ArrowUpRight aria-hidden className="text-text-2" />} />
        </MenuLink>
      );
    }
    if (r.kind === 'more') {
      return (
        <div key={r.key} data-more={r.key}>
          <MenuItem onClick={() => stepIn(r.key)}>
            <RowText label={r.label} note={r.note} mark={<ChevronRight aria-hidden className="text-text-2" />} />
          </MenuItem>
        </div>
      );
    }
    return (
      <MenuItem key={r.key} danger={r.danger} onClick={() => act(r.action)}>
        <RowText label={r.label} note={r.note} />
      </MenuItem>
    );
  };

  const copy = view.copy;
  return (
    <ContextMenu
      at={at}
      gap={gap}
      keys={keys}
      label={view.title}
      onClose={onClose}
      returnTo={returnTo}
      view={path.slice(0, depth).join('/')}
      onKeyDown={(e) => {
        const on = document.activeElement instanceof HTMLElement ? document.activeElement.closest<HTMLElement>('[data-more]') : null;
        if (e.key === 'ArrowRight' && on?.dataset.more) {
          e.preventDefault();
          stepIn(on.dataset.more);
        } else if (e.key === 'ArrowLeft' && depth > 0) {
          e.preventDefault();
          stepBack();
        }
      }}
    >
      {depth > 0 && (
        <MenuItem quiet onClick={stepBack}>
          <ChevronLeft aria-hidden />
          Back
        </MenuItem>
      )}
      {copy ? (
        // The spot's coordinates head the menu, and pressing them copies them.
        <MenuItem quiet onClick={() => act({ do: 'copy', text: copy })}>
          <span className="min-w-0 flex-1 truncate font-mono text-[12px]">{view.title}</span>
          <span className="flex items-center gap-1 text-[11.5px] text-text-2 [&>svg]:size-3">
            <Copy aria-hidden />
            Copy
          </span>
        </MenuItem>
      ) : (
        <div className="px-3 pt-1.5 pb-1" role="presentation">
          <div className="truncate text-[10.5px] leading-[1.3] font-semibold tracking-[0.06em] uppercase">{view.title}</div>
          {view.detail && <div className="truncate text-[11.5px] leading-[1.35] text-text-2">{view.detail}</div>}
        </div>
      )}
      <MenuDivider />
      {view.rows.map(row)}
    </ContextMenu>
  );
}
