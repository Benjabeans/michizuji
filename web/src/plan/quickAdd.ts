import { parseTimeInput } from '@shared';
import type { Minutes } from '@shared';

export interface QuickAdd {
  title: string;
  start: Minutes | null;
  end: Minutes | null;
}

/** A token that can only be a time: it has a colon, am/pm, a range or 時. A bare "7" could be anything. */
const LOOKS_LIKE_TIME = /[:：時]|\d\s*(a|p)\.?m?\.?$|^\d{1,2}(\.\d{2})?\s*[-–—~〜～]\s*\d|\d(am|pm)\b/i;

/**
 * Reads a line typed into a day: an optional time first, then the title.
 * "17:00 Dinner" is Dinner at 17:00; "5pm-7pm Show" has an end; "7 Eleven run" is just a title.
 */
export function parseQuickAdd(text: string): QuickAdd | null {
  const line = text.trim().replace(/\s+/g, ' ');
  if (!line) return null;
  const words = line.split(' ');
  // Try the longest leading run first, so "5 pm" and "17:00 - 19:30" are taken whole.
  for (let n = Math.min(4, words.length - 1); n >= 1; n--) {
    const head = words.slice(0, n).join(' ');
    if (!LOOKS_LIKE_TIME.test(head)) continue;
    const time = parseTimeInput(head);
    if (!time || time.start >= 1440) continue;
    return { title: words.slice(n).join(' '), start: time.start, end: time.end };
  }
  return { title: line, start: null, end: null };
}
