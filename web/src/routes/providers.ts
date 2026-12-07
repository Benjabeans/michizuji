/** The sources of routes the finder can ask. */
import { createNavitime } from './navitime.ts';
import { createTimetable } from './timetable.ts';
import { createTransitous } from './transitous.ts';
import type { RouteProvider } from './types.ts';

const transitous = createTransitous();

/**
 * Open timetables always; NAVITIME as well once the person has put their own key in the
 * device settings. The key never leaves this browser except in requests to NAVITIME's gateway.
 */
export function providersFor(navitimeKey: string): RouteProvider[] {
  return navitimeKey ? [transitous, createNavitime(navitimeKey)] : [transitous];
}

/** The timetable behind the open routes: stations by name, the trains between two of them, one train's whole run. */
export const timetable = createTimetable();
