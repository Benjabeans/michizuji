/**
 * A place put on the map by hand (a right-click, "Add place here") starts with a spot and no
 * name. Two things then happen on its behalf.
 */
import type { Id } from '@shared';
import { nameAt } from '../places/reverse.ts';
import { dropBlankPlace, nameNewPlace } from '../store/actions.ts';
import { beforeLeaving, useTrip } from '../store/trip.ts';
import { useUi } from '../store/ui.ts';

/**
 * Asks what is at the spot, and names the place after it, unless the place has been given a
 * name meanwhile, its pin has been moved or taken off the map, or it is gone. Only the spot is
 * sent (see places/reverse.ts). With no answer, or none worth a name, the place stays as it is
 * for the person to name.
 */
export function nameFromSpot(id: Id, at: { lat: number; lng: number }): AbortController {
  const ctl = new AbortController();
  const asked = useTrip.getState().state?.places[id];
  nameAt(at, { signal: ctl.signal }).then(
    (found) => {
      const place = useTrip.getState().state?.places[id];
      if (!found || !place || !asked || place.name.trim() !== '') return;
      if (place.lat !== asked.lat || place.lng !== asked.lng) return;
      nameNewPlace(id, found.name, found.nameLocal);
      // It is a suggestion: where the name field has the focus the name is selected, so typing replaces it.
      if (typeof requestAnimationFrame !== 'function') return;
      requestAnimationFrame(() => {
        const field = document.activeElement;
        if (field instanceof HTMLInputElement && field.value === found.name) field.select();
      });
    },
    () => {
      // The lookup failed or was called off: the field stays empty for the person to fill.
    },
  );
  return ctl;
}

/**
 * Watches the place's own menu. When it closes with the place still unnamed and unused, the
 * place goes again (with an Undo), so an abandoned right-click leaves nothing behind. When the
 * trip is closed, or another opened, with the menu still open, the place goes quietly first,
 * so the trip is not set aside with it.
 */
export function keepIfNamed(id: Id, lookup: AbortController): void {
  const stop = (): void => {
    unwatch();
    unleave();
  };
  const unwatch = useUi.subscribe((ui) => {
    if (ui.panel?.kind === 'place' && ui.panel.id === id) return;
    stop();
    // After the change that closed the menu has been made, not in the middle of it.
    queueMicrotask(() => {
      if (dropBlankPlace(id)) lookup.abort();
    });
  });
  const unleave = beforeLeaving(() => {
    stop();
    if (dropBlankPlace(id, { quiet: true })) lookup.abort();
  });
}
