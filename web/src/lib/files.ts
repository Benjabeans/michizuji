import { validateState } from '@shared';
import type { TripFile } from '@shared';
import { parseTripFile } from '../store/trip.ts';

/** A trip's name as the start of a file name. */
export function fileStem(name: string): string {
  return name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'trip';
}

/** Saves text as a .json file through the browser's download. */
export function downloadJson(name: string, text: string): void {
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Saves a trip as a .json file through the browser's download. */
export function downloadTrip(file: TripFile): void {
  downloadJson(`${fileStem(file.state.trip.name)}.json`, JSON.stringify(file, null, 2));
}

/** Asks for a trip file and reads it. Null when cancelled; throws when the file isn't a trip. */
export function pickTripFile(): Promise<TripFile | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/json,.json';
    input.onchange = async () => {
      const picked = input.files?.[0];
      if (!picked) return resolve(null);
      const file = parseTripFile(await picked.text());
      if (!file) return reject(new Error('That file is not a trip saved from this app'));
      // A file edited by hand can hold things the app would trip over; say what, rather than load it.
      const problems = validateState(file.state);
      if (problems.length > 0) return reject(new Error(`That trip file has a problem: ${problems[0]}`));
      resolve(file);
    };
    input.oncancel = () => resolve(null);
    input.click();
  });
}

/** Trips imported on this machine, offered by the dev server only. Empty anywhere else. */
export async function listSeeds(): Promise<string[]> {
  if (!import.meta.env.DEV) return [];
  try {
    const res = await fetch('/seed/');
    const names: unknown = res.ok ? await res.json() : [];
    return Array.isArray(names) ? names.filter((n): n is string => typeof n === 'string') : [];
  } catch {
    return [];
  }
}

export async function loadSeed(name: string): Promise<TripFile | null> {
  const res = await fetch(`/seed/${encodeURIComponent(name)}`);
  return res.ok ? parseTripFile(await res.text()) : null;
}
