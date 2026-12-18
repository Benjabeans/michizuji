import { CalendarPlus, Download } from 'lucide-react';
import { daysBetween } from '@shared';
import type { TripState } from '@shared';
import { downloadTrip } from '../lib/files.ts';
import { dateSpan } from '../plan/format.ts';
import { exportCalendar } from '../shell/TripMenu.tsx';
import { tripFileOf, useTrip } from '../store/trip.ts';
import { Capsule, SectionHeading, SheetFrame } from '../ui/index.ts';
import { CategoriesSection } from './settings/CategoriesSection.tsx';
import { plural } from './settings/derive.ts';
import { DeviceSection } from './settings/DeviceSection.tsx';
import { PartsSection } from './settings/PartsSection.tsx';
import { TripSection } from './settings/TripSection.tsx';

/** Trip settings: the trip itself, parts of the day, categories, this device, and the trip file. */
export function SettingsPanel({ state, onClose }: { state: TripState; onClose: () => void }) {
  const { trip } = state;
  const days = daysBetween(trip.startDate, trip.endDate) + 1;
  const shared = useTrip((s) => s.role !== null);
  return (
    <SheetFrame className="overflow-x-clip" kind="Settings" title={trip.name} sub={`${plural(days, 'day')}, ${dateSpan(trip.startDate, trip.endDate)}`} onClose={onClose}>
      <TripSection state={state} />
      <PartsSection state={state} />
      <CategoriesSection state={state} />
      <DeviceSection />
      <SectionHeading>Trip file</SectionHeading>
      <p className="text-text-2">
        {shared
          ? 'This trip is shared. Save a copy to keep one of your own, or to open it without signing in.'
          : 'This trip is kept in this browser only. Save a copy to keep it safe or to open it on another computer.'}
      </p>
      <Capsule className="mt-3" icon={<Download />} onClick={() => downloadTrip(tripFileOf(state))}>
        Save a copy as a file
      </Capsule>
      <SectionHeading>Calendar</SectionHeading>
      <p className="text-text-2">
        Export the plan as an .ics file to add it to Google Calendar, Apple Calendar or Outlook. The file is the plan as it is now: export it again after a change.
      </p>
      <Capsule className="mt-3" icon={<CalendarPlus />} onClick={() => exportCalendar(state)}>
        Export to a calendar (.ics)
      </Capsule>
    </SheetFrame>
  );
}
