import type { TripState } from '@shared';
import { closePanel } from '../store/actions.ts';
import type { Panel } from '../store/ui.ts';
import { ChangesPanel } from './ChangesPanel.tsx';
import { DayPanel } from './DayPanel.tsx';
import { EventPanel } from './EventPanel.tsx';
import { PlacePanel } from './PlacePanel.tsx';
import { SettingsPanel } from './SettingsPanel.tsx';
import { SharePanel } from './SharePanel.tsx';
import { StayPanel } from './StayPanel.tsx';
import { TransportPanel } from './TransportPanel.tsx';

const close = closePanel;

/**
 * Picks the panel for what is open. Each panel edits through the actions in store/actions.ts.
 * `resting` is the day shown in the Plan layout's column while nothing is open: it was not
 * opened, so it has nothing to close.
 */
export function PanelHost({ state, panel, resting = false }: { state: TripState; panel: NonNullable<Panel>; resting?: boolean }) {
  switch (panel.kind) {
    case 'event':
      return <EventPanel state={state} id={panel.id} onClose={close} />;
    case 'place':
      return <PlacePanel state={state} id={panel.id} onClose={close} />;
    case 'stay':
      return <StayPanel state={state} id={panel.id} onClose={close} />;
    case 'day':
      return <DayPanel state={state} date={panel.date} onClose={resting ? undefined : close} />;
    case 'transport':
      return <TransportPanel state={state} owner={panel.owner} onClose={close} />;
    case 'changes':
      return <ChangesPanel state={state} onClose={close} />;
    case 'settings':
      return <SettingsPanel state={state} onClose={close} />;
    case 'share':
      return <SharePanel state={state} onClose={close} />;
  }
}
