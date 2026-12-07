/**
 * What a block is called (docs/plan.md §8). A block has up to three things to go by: the place
 * it is at, a few words of the person's own, and a category. Its title is the first of those it
 * has, in that order; whatever is left goes on the line under the title. With none of the
 * three it has no title, and the screens say "Untitled".
 */
import type { Category, Place, TripEvent, TripState } from './types.ts';

/** Shown where a block has neither a place, nor words, nor a category. */
export const UNTITLED = 'Untitled';

export interface Face {
  /** The place's name, else the words, else the category's name. Empty with none of them. */
  title: string;
  /** Which of them the title is. */
  by: 'place' | 'words' | 'category' | 'none';
  /** The place's name in local script, to follow the title when the title is the place. */
  local: string;
  /** The block's place, named or not. */
  place: Place | null;
  /** The block's category, wherever it is shown. */
  category: Category | null;
  /** The category, when it is not already the title: it starts the line under the title. */
  categoryUnder: Category | null;
  /** The words, when they are not already the title: they follow the category on that line. */
  wordsUnder: string;
}

export function faceOf(state: TripState, ev: TripEvent): Face {
  const place = (ev.placeId ? state.places[ev.placeId] : undefined) ?? null;
  const category = (ev.categoryId ? state.trip.categories.find((c) => c.id === ev.categoryId) : undefined) ?? null;
  return faceFrom(ev, place, category);
}

/** The same, for a caller that already holds the block's place and category. */
export function faceFrom(ev: Pick<TripEvent, 'title'>, place: Place | null, category: Category | null): Face {
  const words = (ev.title ?? '').trim();
  const placeName = (place?.name ?? '').trim();
  if (placeName) {
    const local = (place!.nameLocal ?? '').trim();
    // The same name in another case or width is not a second name.
    const repeats = local.normalize('NFKC').toLowerCase() === placeName.normalize('NFKC').toLowerCase();
    return { title: placeName, by: 'place', local: repeats ? '' : local, place, category, categoryUnder: category, wordsUnder: words };
  }
  if (words) return { title: words, by: 'words', local: '', place, category, categoryUnder: category, wordsUnder: '' };
  if (category) return { title: category.name, by: 'category', local: '', place, category, categoryUnder: null, wordsUnder: '' };
  return { title: '', by: 'none', local: '', place, category, categoryUnder: null, wordsUnder: '' };
}

/** A block's title for a sentence, a list or a label: never empty. */
export function nameOf(state: TripState, ev: TripEvent): string {
  return faceOf(state, ev).title || UNTITLED;
}
