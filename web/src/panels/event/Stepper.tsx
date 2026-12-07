import { ChevronLeft, ChevronRight } from 'lucide-react';
import { buildDay } from '@shared';
import type { TripEvent, TripState } from '@shared';
import { useUi } from '../../store/ui.ts';
import { IconButton } from '../../ui/index.ts';

/**
 * Two arrows on the menu's strip that step through the day's blocks in order. Only in the Map
 * layout, which has no plan to press: there a block is otherwise reached by its pin, and one
 * with no place not at all.
 */
export function BlockStepper({ state, ev }: { state: TripState; ev: TripEvent }) {
  const layout = useUi((s) => s.layout);
  if (layout !== 'map') return null;
  const order = buildDay(state, ev.date).rows.flatMap((row) => (row.kind === 'event' ? [row.event.id] : []));
  const at = order.indexOf(ev.id);
  if (at < 0 || order.length < 2) return null;
  const go = (to: number) => useUi.getState().openPanel({ kind: 'event', id: order[to]! });
  return (
    <span className="flex shrink-0 items-center gap-1.5 text-[12px] tnum" role="group" aria-label="Blocks of the day">
      <IconButton label="Previous block" size={26} tone="strip" disabled={at === 0} onClick={() => go(at - 1)}>
        <ChevronLeft />
      </IconButton>
      <span aria-label={`Block ${at + 1} of ${order.length}`}>
        {at + 1} of {order.length}
      </span>
      <IconButton label="Next block" size={26} tone="strip" disabled={at === order.length - 1} onClick={() => go(at + 1)}>
        <ChevronRight />
      </IconButton>
    </span>
  );
}
