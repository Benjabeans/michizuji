/**
 * The one-time conversion of a version-2 trip to version 3. (Version 3 to the current model is
 * in arrive.ts.)
 *
 * In version 2 every event had a title of its own, and most of the time it only repeated the
 * name of the event's place. Now a block is called by its place, and `title` holds a few words
 * of the person's own, shown under the place (or as the title while there is no place; see
 * face.ts). So a title that says nothing but the place is dropped, the place's name is taken
 * out of one that says more ("Dinner at Kikunoi" keeps "Dinner"), and anything else is kept
 * whole. The title in local script goes with the place when that is what it named, and joins
 * the words otherwise. Nothing the person typed is thrown away unless it is on screen anyway.
 */
import type { Id, Place, TripEventV2, TripEventV3, TripStateV2, TripStateV3 } from './types.ts';
import type { UpgradeNote } from './upgrade.ts';

/** The same letters, whatever the case, width, spacing or punctuation. */
function key(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, ' ')
    .trim();
}

/** The same again with the spaces gone too: in Japanese a space inside a name is optional. */
function tight(text: string): string {
  return key(text).replace(/ /g, '');
}

const same = (a: string, b: string) => key(a) === key(b) || tight(a) === tight(b);

const str = (value: unknown): string => (typeof value === 'string' ? value : '');

function escapeRe(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Loose ends left where a name was taken out: separators, and brackets around all that remains. */
function tidy(text: string): string {
  let out = text.replace(/\s+/g, ' ').trim();
  out = out.replace(/^[\s\-–—:：,、·・/|@]+|[\s\-–—:：,、·・/|@]+$/g, '').trim();
  // One pair of brackets around everything that is left, and none inside it.
  const wrapped = /^(?:\(([^()]*)\)|（([^（）]*)）|\[([^[\]]*)\]|［([^［］]*)］|「([^「」]*)」|『([^『』]*)』)$/.exec(out);
  if (wrapped) out = (wrapped.slice(1).find((g) => g !== undefined) ?? '').trim();
  return out;
}

/**
 * `title` with the place's name taken out, along with the "at" or "in" that led to it. Null
 * when the name isn't in it as whole words.
 */
function without(title: string, name: string): string | null {
  if (!name.trim()) return null;
  const edge = '(?<![\\p{L}\\p{N}])';
  const end = '(?![\\p{L}\\p{N}])';
  // The spaces inside the name may be missing or doubled in the title.
  const body = name.trim().split(/\s+/).map(escapeRe).join('\\s*');
  const re = new RegExp(`(?:${edge}(?:at|in|@)\\s*(?:the\\s+)?)?${edge}${body}${end}`, 'iu');
  const found = re.exec(title);
  if (found) return tidy(`${title.slice(0, found.index)} ${title.slice(found.index + found[0].length)}`);
  // With full-width letters folded, when that is what it takes to find the name. The name is
  // cut out of the title as it was typed, so the words that stay are the person's own letters;
  // that needs the folded text to line up with the typed one, letter for letter.
  const folded = title.normalize('NFKC');
  if (folded === title || folded.length !== title.length) return null;
  const again = new RegExp(re.source.normalize('NFKC'), 'iu').exec(folded);
  return again ? tidy(`${title.slice(0, again.index)} ${title.slice(again.index + again[0].length)}`) : null;
}

/** `words` and `more` on one line, unless `more` is already said in it. */
function joined(words: string, more: string): string {
  if (!more) return words;
  if (!words) return more;
  return key(words).includes(key(more)) ? words : `${words} ${more}`;
}

/** What is left for a block's own words when it is called by `place`. */
function wordsFor(title: string, place: Place): string {
  const t = title.trim();
  if (!t) return '';
  const names = [str(place.name), str(place.nameLocal)].map((n) => n.trim()).filter(Boolean);
  // It says the place, or the first part of the place's name ("Kajo" for Kajo Park).
  if (names.some((n) => same(n, t) || key(n).startsWith(`${key(t)} `))) return '';
  for (const n of names) {
    const rest = without(t, n);
    if (rest !== null) return rest;
  }
  return t;
}

/** Brings a version-2 trip to version 3, and says which blocks are now called differently. */
export function renameByPlace(old: TripStateV2): { state: TripStateV3; notes: UpgradeNote[] } {
  const places: Record<Id, Place> = { ...old.places };
  const events: Record<Id, TripEventV3> = {};
  const notes: UpgradeNote[] = [];
  // Anything in the list that is not a category is left behind, so the rest of the app can count on the list.
  const categories = (Array.isArray(old.trip.categories) ? old.trip.categories : []).filter((c) => c !== null && typeof c === 'object' && typeof c.id === 'string');
  const known = new Set(categories.map((c) => c.id));

  for (const [id, was] of Object.entries(old.events)) {
    // Not an event at all: nothing to keep.
    if (was === null || typeof was !== 'object') continue;
    const { titleLocal: localRaw, ...rest } = was as TripEventV2 & { titleLocal?: unknown };
    const title = str(was.title);
    const local = str(localRaw).trim();
    const placeKey = typeof was.placeId === 'string' ? was.placeId : null;
    const place = placeKey !== null ? places[placeKey] : undefined;
    const placeName = str(place?.name).trim();
    let words = title.trim();

    if (place && placeKey !== null && placeName) {
      const placeLocal = str(place.nameLocal).trim();
      words = wordsFor(title, place);
      /** The title said the place and nothing else, so a local title beside it named the place too. */
      const titleWasPlace = title.trim() !== '' && words === '';
      if (local && !same(local, placeName) && !(placeLocal && same(local, placeLocal))) {
        if (titleWasPlace && !placeLocal) places[placeKey] = { ...place, nameLocal: local };
        // Otherwise it is more of the person's own words.
        else words = joined(words, local);
      }
      // Worth telling only where the block reads differently now: it had a title that was not its place.
      if (title.trim() && !same(title, placeName) && !(placeLocal && same(title, placeLocal))) {
        notes.push({
          date: was.date,
          title: title.trim(),
          what: 'named',
          text: words
            ? `"${title.trim()}" is now called by its place, ${placeName}, with "${words}" under it.`
            : `"${title.trim()}" is now called by its place, ${placeName}.`,
        });
      }
    } else {
      words = joined(words, local);
    }

    events[id] = { ...rest, title: words, categoryId: typeof was.categoryId === 'string' && known.has(was.categoryId) ? was.categoryId : null };
  }

  notes.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { state: { ...old, trip: { ...old.trip, categories }, events, places }, notes };
}
