/**
 * Short messages to the person using the app ("Deleted", with an Undo). Actions call `notify`;
 * the app points it at the toast stack once that is mounted.
 */
export interface Note {
  text: string;
  tone?: 'info' | 'error';
  action?: { label: string; run: () => void };
}

let sink: (note: Note) => void = () => {};

export function setNotifySink(fn: (note: Note) => void): void {
  sink = fn;
}

export function notify(note: Note): void {
  sink(note);
}
