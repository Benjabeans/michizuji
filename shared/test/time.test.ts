import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  addDays,
  dateParts,
  datesInRange,
  dayOverflow,
  daysBetween,
  epochMsToZoned,
  formatDuration,
  formatTime,
  isDateStr,
  localZone,
  nowInZone,
  parseDurationInput,
  parseTimeInput,
  type Clock,
  tzOffsetMinutes,
  zoneAbbrev,
  zonedToEpochMs,
} from '../src/time.ts';

const TOKYO = 'Asia/Tokyo';
const LA = 'America/Los_Angeles';
const KOLKATA = 'Asia/Kolkata';
const HONOLULU = 'Pacific/Honolulu';
const PAGO_PAGO = 'Pacific/Pago_Pago';
const KIRITIMATI = 'Pacific/Kiritimati';

const HOUR = 3_600_000;
const utc = (y: number, mo: number, d: number, h = 0, mi = 0) => Date.UTC(y, mo - 1, d, h, mi);

/**
 * Runs a block of tests with the runtime's own zone switched (Node re-reads process.env.TZ when it
 * is assigned), so anything that leaks local time shows up as a failure in one of them.
 */
const RUNTIME_ZONES = ['Asia/Tokyo', 'America/Los_Angeles', 'Pacific/Kiritimati', 'Pacific/Pago_Pago', 'UTC'];
function withRuntimeZone(tz: string) {
  let saved: string | undefined;
  beforeAll(() => {
    saved = process.env.TZ;
    process.env.TZ = tz;
  });
  afterAll(() => {
    if (saved === undefined) delete process.env.TZ;
    else process.env.TZ = saved;
  });
}

// ---------------------------------------------------------------------------------------------
// parseTimeInput
// ---------------------------------------------------------------------------------------------

describe('parseTimeInput: single times', () => {
  const cases: [string, number][] = [
    ['17', 1020],
    ['7', 420],
    ['0', 0],
    ['00', 0],
    ['07', 420],
    ['12', 720],
    ['23', 1380],
    ['17:00', 1020],
    ['17.00', 1020],
    ['9:05', 545],
    ['09:05', 545],
    ['0:00', 0],
    ['23:59', 1439],
    ['1700', 1020],
    ['0530', 330],
    ['530', 330],
    ['930', 570],
    ['007', 7],
    ['0000', 0],
    ['2359', 1439],
    ['5pm', 1020],
    ['5 pm', 1020],
    ['5PM', 1020],
    ['5p', 1020],
    ['5a', 300],
    ['5 p.m.', 1020],
    ['5 a.m.', 300],
    ['5:30pm', 1050],
    ['5:30 PM', 1050],
    ['5.30pm', 1050],
    ['530pm', 1050],
    ['1130am', 690],
    ['12am', 0],
    ['12pm', 720],
    ['12:30am', 30],
    ['12:30pm', 750],
    ['11:59pm', 1439],
    ['noon', 720],
    ['Noon', 720],
    ['12 noon', 720],
    ['midnight', 0],
    ['MIDNIGHT', 0],
  ];
  it.each(cases)('%j → %i', (input, start) => {
    expect(parseTimeInput(input)).toEqual({ start, end: null });
  });
});

describe('parseTimeInput: tolerated spellings', () => {
  const cases: [string, number][] = [
    ['  17:00  ', 1020],
    ['\t5pm\n', 1020],
    ['17h', 1020],
    ['17h30', 1050],
    ['17H30', 1050],
    ['9h05', 545],
    ['1700h', 1020],
    ['１７：３０', 1050],
    ['１７', 1020],
    ['５ｐｍ', 1020],
    ['17時', 1020],
    ['17時30分', 1050],
    ['9時5分', 545],
    ['5時半', 330],
    ['午後5時', 1020],
    ['午後5時半', 1050],
    ['午前11時', 660],
    ['午後12時', 720],
    ['午前12時', 0],
    ['１７時３０分', 1050],
  ];
  it.each(cases)('%j → %i', (input, start) => {
    expect(parseTimeInput(input)).toEqual({ start, end: null });
  });
});

describe('parseTimeInput: ranges', () => {
  const cases: [string, number, number][] = [
    ['17:00-19:30', 1020, 1170],
    ['17:00 - 19:30', 1020, 1170],
    ['17–19:30', 1020, 1170],
    ['17—19:30', 1020, 1170],
    ['17~19:30', 1020, 1170],
    ['17:00〜19:30', 1020, 1170],
    ['17:00～19:30', 1020, 1170],
    ['17:00 to 19:30', 1020, 1170],
    ['17to19', 1020, 1140],
    ['17 until 19:30', 1020, 1170],
    ['17 TO 19:30', 1020, 1170],
    ['9 to 10:15', 540, 615],
    ['1700-1930', 1020, 1170],
    ['17h-19h30', 1020, 1170],
    ['17時-19時30分', 1020, 1170],
    ['１７：００－１９：３０', 1020, 1170],
    ['5pm-7pm', 1020, 1140],
    ['5:30pm - 7:15pm', 1050, 1155],
    ['10am-2pm', 600, 840],
    ['11am-12pm', 660, 720],
    ['noon-2pm', 720, 840],
    ['0-1', 0, 60],
    ['1-2', 60, 120],
    ['8:00-8:01', 480, 481],
  ];
  it.each(cases)('%j → %i–%i', (input, start, end) => {
    expect(parseTimeInput(input)).toEqual({ start, end });
  });
});

describe('parseTimeInput: am/pm carried across a range', () => {
  // A bare hour 1–12 (no leading zero, no am/pm) can mean either half of the day; the reading
  // with the shorter span wins.
  const cases: [string, number, number][] = [
    ['5-7pm', 1020, 1140],
    ['5 - 7 pm', 1020, 1140],
    ['5:30-7pm', 1050, 1140],
    ['11-1pm', 660, 780],
    ['9-5pm', 540, 1020],
    ['12-2pm', 720, 840],
    ['10-11am', 600, 660],
    ['6-11pm', 1080, 1380],
    ['11-1am', 1380, 1500],
    ['9-12am', 1260, 1440],
    ['12-12am', 720, 1440],
    ['11-noon', 660, 720],
    ['11-midnight', 1380, 1440],
    ['13-3pm', 780, 900],
    ['5pm-7', 1020, 1140],
    ['11am-1', 660, 780],
    ['9am-10', 540, 600],
    ['11am-12:30', 660, 750],
    ['10pm-2', 1320, 1560],
    ['noon-2', 720, 840],
    ['9-5', 540, 1020],
    ['11-1', 660, 780],
    ['10-12', 600, 720],
    ['9-10', 540, 600],
    ['5 to 7', 300, 420],
    ['22-10', 1320, 2040],
    ['5-5pm', 300, 1020],
    ['09:00-05:00', 540, 1740],
    ['11:00-01:00', 660, 1500],
    ['05-7pm', 300, 1140],
  ];
  it.each(cases)('%j → %i–%i', (input, start, end) => {
    expect(parseTimeInput(input)).toEqual({ start, end });
  });
});

describe('parseTimeInput: ranges that cross midnight', () => {
  const cases: [string, number, number][] = [
    ['11pm-1am', 1380, 1500],
    ['11:30pm-12:15am', 1410, 1455],
    ['22-1', 1320, 1500],
    ['22:00-01:30', 1320, 1530],
    ['23:00-0:30', 1380, 1470],
    ['20-6', 1200, 1800],
    ['13-1', 780, 1500],
    ['22-24', 1320, 1440],
    ['22:00-24:00', 1320, 1440],
    ['10pm-midnight', 1320, 1440],
    ['10pm-12am', 1320, 1440],
    ['18:00-17:59', 1080, 2519],
    ['0-24', 0, 1440],
    ['midnight-2am', 0, 120],
  ];
  it.each(cases)('%j → %i–%i', (input, start, end) => {
    const r = parseTimeInput(input);
    expect(r).toEqual({ start, end });
    expect(r!.end! - r!.start).toBeGreaterThan(0);
    expect(r!.end! - r!.start).toBeLessThanOrEqual(1440);
  });
});

describe('parseTimeInput: an end equal to the start is not a range', () => {
  const cases: [string, number][] = [
    ['17:00-17:00', 1020],
    ['17-17', 1020],
    ['9-9', 540],
    ['5pm-5pm', 1020],
    ['17:00-5pm', 1020],
    ['5pm to 17:00', 1020],
    ['noon-12pm', 720],
    ['midnight-0:00', 0],
  ];
  it.each(cases)('%j → %i with no end', (input, start) => {
    expect(parseTimeInput(input)).toEqual({ start, end: null });
  });
});

describe('parseTimeInput: rejects', () => {
  const cases: string[] = [
    '',
    '   ',
    'lunch',
    'abc',
    'tomorrow',
    'pm',
    'h',
    '17:60',
    '5:75pm',
    '1760',
    '17:5',
    '24',
    '24:00',
    '2400',
    '24h',
    '25',
    '24:30',
    '99',
    '12345',
    '13pm',
    '0am',
    '00:30am',
    '-5',
    '−5',
    '-17:00',
    '- 5pm',
    '1-2-3',
    '17-19-21',
    '5pm-7pm-9pm',
    '17:00:00',
    '1:2:3',
    '5pm-',
    '17:00 to',
    '-',
    '17-25',
    '17:00-24:30',
    '17:00-lunch',
    '24:00-02:00',
    '5pm pm',
    '午後17時',
    '午後5pm',
    '17時60分',
    '17,5',
    '1.5',
    '5 o clock',
  ];
  it.each(cases)('%j → null', (input) => {
    expect(parseTimeInput(input)).toBeNull();
  });
});

describe('parseTimeInput: round trips with formatTime', () => {
  for (const clock of ['24', '12'] as Clock[]) {
    it(`reads back every minute of the day (${clock}-hour clock)`, () => {
      for (let m = 0; m < 1440; m++) {
        const text = formatTime(m, clock);
        expect(parseTimeInput(text), text).toEqual({ start: m, end: null });
      }
    });
  }

  it('reads back any range written on the 12-hour clock, spans up to 24 h', () => {
    for (let start = 0; start < 1440; start += 17) {
      for (let span = 1; span < 1440; span += 23) {
        const text = `${formatTime(start, '12')}-${formatTime(start + span, '12')}`;
        expect(parseTimeInput(text), text).toEqual({ start, end: start + span });
      }
    }
  });

  it('reads back any range written on the 24-hour clock, spans up to 12 h', () => {
    for (let start = 0; start < 1440; start += 13) {
      for (let span = 1; span <= 720; span += 11) {
        const text = `${formatTime(start)}–${formatTime(start + span)}`;
        expect(parseTimeInput(text), text).toEqual({ start, end: start + span });
      }
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Durations
// ---------------------------------------------------------------------------------------------

describe('parseDurationInput', () => {
  const cases: [string, number][] = [
    ['90', 90],
    ['5', 5],
    ['45m', 45],
    ['45 m', 45],
    ['45min', 45],
    ['45 min', 45],
    ['45 mins', 45],
    ['45 minutes', 45],
    ['1 minute', 1],
    ['90 min', 90],
    ['1h', 60],
    ['1 h', 60],
    ['1hr', 60],
    ['2 hrs', 120],
    ['1 hour', 60],
    ['2 hours', 120],
    ['1h30', 90],
    ['1h30m', 90],
    ['1h 30', 90],
    ['1 h 30', 90],
    ['1 h 05', 65],
    ['1 hr 30 min', 90],
    ['1 hour 30 minutes', 90],
    ['2h 0', 120],
    ['1:30', 90],
    ['0:45', 45],
    ['10:00', 600],
    ['1.5h', 90],
    ['1.5 hours', 90],
    ['0.5h', 30],
    ['.5h', 30],
    ['1,5h', 90],
    ['1.25 h', 75],
    ['1.33h', 80],
    ['2.5 min', 3],
    ['  45 MIN ', 45],
    ['2H', 120],
    ['１時間３０分', 90],
    ['1時間30分', 90],
    ['2時間', 120],
    ['45分', 45],
    ['24h', 1440],
  ];
  it.each(cases)('%j → %i', (input, minutes) => {
    expect(parseDurationInput(input)).toBe(minutes);
  });

  const rejects: string[] = [
    '',
    ' ',
    'abc',
    'soon',
    '0',
    '0m',
    '0h',
    '0:00',
    '0.001h',
    '-5',
    '-1h',
    '1.5',
    '1:75',
    '1:5',
    '1h75',
    '1.5h30',
    '1h30h',
    '1 day',
    'h',
    'min',
    '1 2',
    '1:30:00',
  ];
  it.each(rejects)('%j → null', (input) => {
    expect(parseDurationInput(input)).toBeNull();
  });

  it('reads back everything formatDuration writes', () => {
    for (let m = 1; m <= 3000; m++) expect(parseDurationInput(formatDuration(m))).toBe(m);
  });
});

describe('formatDuration', () => {
  const cases: [number, string][] = [
    [150, '2 h 30'],
    [120, '2 h'],
    [45, '45 min'],
    [0, '0 min'],
    [1, '1 min'],
    [59, '59 min'],
    [60, '1 h'],
    [61, '1 h 01'],
    [65, '1 h 05'],
    [90, '1 h 30'],
    [1440, '24 h'],
    [1530, '25 h 30'],
    [44.6, '45 min'],
    [-30, '-30 min'],
    [-90, '-1 h 30'],
  ];
  it.each(cases)('%d → %j', (min, text) => {
    expect(formatDuration(min)).toBe(text);
  });
});

// ---------------------------------------------------------------------------------------------
// Clock formatting
// ---------------------------------------------------------------------------------------------

describe('formatTime', () => {
  const cases: [number, string, string][] = [
    [1020, '17:00', '5:00 pm'],
    [0, '00:00', '12:00 am'],
    [1, '00:01', '12:01 am'],
    [59, '00:59', '12:59 am'],
    [60, '01:00', '1:00 am'],
    [545, '09:05', '9:05 am'],
    [719, '11:59', '11:59 am'],
    [720, '12:00', '12:00 pm'],
    [750, '12:30', '12:30 pm'],
    [780, '13:00', '1:00 pm'],
    [1439, '23:59', '11:59 pm'],
    [1440, '00:00', '12:00 am'],
    [1530, '01:30', '1:30 am'],
    [2880 + 1020, '17:00', '5:00 pm'],
    [-60, '23:00', '11:00 pm'],
    [1020.9, '17:00', '5:00 pm'],
  ];
  it.each(cases)('%d → %j / %j', (min, h24, h12) => {
    expect(formatTime(min, '24')).toBe(h24);
    expect(formatTime(min, '12')).toBe(h12);
  });

  it('uses the 24-hour clock by default', () => {
    expect(formatTime(1020)).toBe('17:00');
  });
});

describe('dayOverflow', () => {
  const cases: [number, number][] = [
    [0, 0],
    [1020, 0],
    [1439, 0],
    [1440, 1],
    [1530, 1],
    [2879, 1],
    [2880, 2],
    [-1, -1],
    [-1440, -1],
    [-1441, -2],
  ];
  it.each(cases)('%d → %d', (min, days) => {
    expect(dayOverflow(min)).toBe(days);
  });

  it('pairs with formatTime to describe an end past midnight', () => {
    const r = parseTimeInput('11pm-1:30am')!;
    expect([formatTime(r.end!), dayOverflow(r.end!)]).toEqual(['01:30', 1]);
  });
});

// ---------------------------------------------------------------------------------------------
// Calendar dates
// ---------------------------------------------------------------------------------------------

describe('isDateStr', () => {
  const good = ['2026-12-28', '2028-02-29', '2000-02-29', '2026-12-31', '2027-01-01', '2026-04-30', '0001-01-01', '9999-12-31'];
  const bad = [
    '2026-02-29',
    '1900-02-29',
    '2100-02-29',
    '2026-13-01',
    '2026-00-10',
    '2026-04-31',
    '2026-06-31',
    '2026-12-32',
    '2026-12-00',
    '2026-1-05',
    '2026-01-5',
    '26-12-28',
    '2026/12/28',
    '20261228',
    '2026-12-28T00:00',
    ' 2026-12-28',
    '2026-12-28 ',
    '',
    'abcd-ef-gh',
    '２０２６-12-28',
  ];
  it.each(good)('%j is a date', (s) => expect(isDateStr(s)).toBe(true));
  it.each(bad)('%j is not a date', (s) => expect(isDateStr(s)).toBe(false));
  it('is false for non-strings that slip in from JSON', () => {
    expect(isDateStr(undefined as unknown as string)).toBe(false);
    expect(isDateStr(20261228 as unknown as string)).toBe(false);
  });
});

describe.each(RUNTIME_ZONES)('calendar dates with the runtime in %s', (runtimeTz) => {
  withRuntimeZone(runtimeTz);

  it('really is running in that zone', () => {
    expect(localZone()).toBe(runtimeTz);
  });

  const adds: [string, number, string][] = [
    ['2026-12-31', 1, '2027-01-01'],
    ['2027-01-01', -1, '2026-12-31'],
    ['2028-02-28', 1, '2028-02-29'],
    ['2028-02-29', 1, '2028-03-01'],
    ['2028-03-01', -1, '2028-02-29'],
    ['2027-02-28', 1, '2027-03-01'],
    ['2026-03-01', -1, '2026-02-28'],
    ['2026-03-07', 1, '2026-03-08'],
    ['2026-03-08', 1, '2026-03-09'],
    ['2026-10-31', 1, '2026-11-01'],
    ['2026-11-01', 1, '2026-11-02'],
    ['2026-12-28', 0, '2026-12-28'],
    ['2026-12-22', 13, '2027-01-04'],
    ['2027-01-04', -13, '2026-12-22'],
    ['2026-01-01', 365, '2027-01-01'],
    ['2028-01-01', 366, '2029-01-01'],
    ['2026-01-31', 28, '2026-02-28'],
  ];
  it.each(adds)('addDays(%j, %i) → %j', (date, n, expected) => {
    expect(addDays(date, n)).toBe(expected);
  });

  const betweens: [string, string, number][] = [
    ['2026-12-22', '2027-01-04', 13],
    ['2027-01-04', '2026-12-22', -13],
    ['2026-12-28', '2026-12-28', 0],
    ['2026-12-31', '2027-01-01', 1],
    ['2028-02-28', '2028-03-01', 2],
    ['2027-02-28', '2027-03-01', 1],
    ['2026-03-07', '2026-03-09', 2],
    ['2026-10-31', '2026-11-02', 2],
    ['2026-01-01', '2027-01-01', 365],
    ['2028-01-01', '2029-01-01', 366],
  ];
  it.each(betweens)('daysBetween(%j, %j) → %i', (a, b, n) => {
    expect(daysBetween(a, b)).toBe(n);
  });

  it('lists dates inclusively', () => {
    expect(datesInRange('2026-12-30', '2027-01-02')).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
    expect(datesInRange('2028-02-28', '2028-03-01')).toEqual(['2028-02-28', '2028-02-29', '2028-03-01']);
    expect(datesInRange('2026-03-07', '2026-03-09')).toEqual(['2026-03-07', '2026-03-08', '2026-03-09']);
    expect(datesInRange('2026-12-28', '2026-12-28')).toEqual(['2026-12-28']);
    expect(datesInRange('2026-12-29', '2026-12-28')).toEqual([]);
    const trip = datesInRange('2026-12-22', '2027-01-04');
    expect(trip).toHaveLength(14);
    expect([trip[0], trip[13]]).toEqual(['2026-12-22', '2027-01-04']);
  });

  const parts: [string, string, number, string, number][] = [
    ['2026-12-28', 'Mon', 28, 'Dec', 2026],
    ['2026-12-31', 'Thu', 31, 'Dec', 2026],
    ['2027-01-01', 'Fri', 1, 'Jan', 2027],
    ['2028-02-29', 'Tue', 29, 'Feb', 2028],
    ['2028-03-01', 'Wed', 1, 'Mar', 2028],
    ['2000-02-29', 'Tue', 29, 'Feb', 2000],
    ['2026-03-08', 'Sun', 8, 'Mar', 2026],
    ['2026-11-01', 'Sun', 1, 'Nov', 2026],
    ['1970-01-01', 'Thu', 1, 'Jan', 1970],
    ['2026-01-01', 'Thu', 1, 'Jan', 2026],
  ];
  it.each(parts)('dateParts(%j) → %s %i %s %i', (date, weekday, day, month, year) => {
    expect(dateParts(date)).toEqual({ weekday, day, month, year });
  });

  it('agrees with Intl (in UTC) and with addDays for every day of 2024–2031', () => {
    const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
    let date = '2024-01-01';
    for (let i = 0; i < 365 * 8 + 2; i++) {
      const [y, m, d] = date.split('-').map(Number) as [number, number, number];
      const want = Object.fromEntries(fmt.formatToParts(Date.UTC(y, m - 1, d)).map((p) => [p.type, p.value]));
      expect(dateParts(date)).toEqual({ weekday: want.weekday, day: Number(want.day), month: want.month, year: Number(want.year) });
      expect(isDateStr(date)).toBe(true);
      const next = addDays(date, 1);
      expect(daysBetween(date, next)).toBe(1);
      expect(addDays(next, -1)).toBe(date);
      date = next;
    }
    expect(date).toBe('2032-01-01');
  });

  it('keeps addDays and daysBetween inverse over long jumps', () => {
    for (const k of [-1000, -366, -365, -31, -1, 0, 1, 30, 365, 366, 1000]) {
      for (const d of ['2026-12-22', '2028-02-29', '2027-03-14', '2026-11-01']) {
        expect(daysBetween(d, addDays(d, k))).toBe(k);
      }
    }
  });
});

describe('calendar dates: bad input', () => {
  it('throws RangeError for anything but a real date', () => {
    expect(() => addDays('2026-02-30', 1)).toThrow(RangeError);
    expect(() => addDays('nope', 1)).toThrow(/YYYY-MM-DD/);
    expect(() => daysBetween('2026-12-01', '2026-12-1')).toThrow(RangeError);
    expect(() => datesInRange('2026-12-01', '')).toThrow(RangeError);
    expect(() => dateParts('2026-13-01')).toThrow(RangeError);
  });
  it('throws RangeError for a fractional day count', () => {
    expect(() => addDays('2026-12-01', 1.5)).toThrow(RangeError);
    expect(() => addDays('2026-12-01', Number.NaN)).toThrow(RangeError);
  });
});

// ---------------------------------------------------------------------------------------------
// Time zones
// ---------------------------------------------------------------------------------------------

describe.each(RUNTIME_ZONES)('Tokyo ↔ Los Angeles in winter, runtime in %s', (runtimeTz) => {
  withRuntimeZone(runtimeTz);

  it('2026-12-30 17:00 Tokyo is 2026-12-30 00:00 Los Angeles', () => {
    const ms = zonedToEpochMs('2026-12-30', 17 * 60, TOKYO);
    expect(ms).toBe(utc(2026, 12, 30, 8));
    expect(epochMsToZoned(ms, LA)).toEqual({ date: '2026-12-30', minutes: 0 });
    expect(zonedToEpochMs('2026-12-30', 0, LA)).toBe(ms);
  });

  it('2026-12-10 10:00 Tokyo is 2026-12-09 17:00 Los Angeles', () => {
    const ms = zonedToEpochMs('2026-12-10', 10 * 60, TOKYO);
    expect(ms).toBe(utc(2026, 12, 10, 1));
    expect(epochMsToZoned(ms, LA)).toEqual({ date: '2026-12-09', minutes: 17 * 60 });
    expect(epochMsToZoned(ms, TOKYO)).toEqual({ date: '2026-12-10', minutes: 600 });
  });

  it('gives the offsets and names', () => {
    const ms = utc(2026, 12, 30, 8);
    expect(tzOffsetMinutes(ms, TOKYO)).toBe(540);
    expect(tzOffsetMinutes(ms, LA)).toBe(-480);
    expect(zoneAbbrev(ms, TOKYO)).toBe('JST');
    expect(zoneAbbrev(ms, LA)).toBe('PST');
  });
});

describe('zonedToEpochMs / epochMsToZoned: fixed cases', () => {
  const cases: [string, string, number, number][] = [
    [TOKYO, '2026-12-30', 1020, utc(2026, 12, 30, 8)],
    [TOKYO, '2027-01-01', 0, utc(2026, 12, 31, 15)],
    [TOKYO, '2026-12-22', 1439, utc(2026, 12, 22, 14, 59)],
    [LA, '2026-12-30', 0, utc(2026, 12, 30, 8)],
    [LA, '2026-07-04', 720, utc(2026, 7, 4, 19)],
    [KOLKATA, '2026-12-30', 810, utc(2026, 12, 30, 8)],
    [KOLKATA, '2026-06-15', 0, utc(2026, 6, 14, 18, 30)],
    [KOLKATA, '2026-06-15', 345, utc(2026, 6, 15, 0, 15)],
    [HONOLULU, '2026-12-30', 1380, utc(2026, 12, 31, 9)],
    [PAGO_PAGO, '2026-12-30', 1320, utc(2026, 12, 31, 9)],
    [KIRITIMATI, '2026-12-31', 1380, utc(2026, 12, 31, 9)],
    ['UTC', '2026-12-30', 1020, utc(2026, 12, 30, 17)],
  ];
  it.each(cases)('%s %s %i ↔ instant %i', (tz, date, minutes, ms) => {
    expect(zonedToEpochMs(date, minutes, tz)).toBe(ms);
    expect(epochMsToZoned(ms, tz)).toEqual({ date, minutes });
  });

  it('drops seconds when reading an instant', () => {
    expect(epochMsToZoned(utc(2026, 12, 30, 8) + 59_999, TOKYO)).toEqual({ date: '2026-12-30', minutes: 1020 });
    expect(epochMsToZoned(utc(2026, 12, 30, 8) - 1, TOKYO)).toEqual({ date: '2026-12-30', minutes: 1019 });
  });

  it('rolls minutes past 1440 or below 0 into the date', () => {
    const base = zonedToEpochMs('2026-12-31', 90, TOKYO);
    expect(zonedToEpochMs('2026-12-30', 1530, TOKYO)).toBe(base);
    expect(zonedToEpochMs('2026-12-29', 2880 + 90, TOKYO)).toBe(base);
    expect(zonedToEpochMs('2027-01-01', 90 - 1440, TOKYO)).toBe(base);
    expect(zonedToEpochMs('2027-01-01', -60, TOKYO)).toBe(zonedToEpochMs('2026-12-31', 1380, TOKYO));
    // an end past midnight that lands in the spring-forward gap
    expect(zonedToEpochMs('2026-03-07', 1440 + 150, LA)).toBe(zonedToEpochMs('2026-03-08', 150, LA));
  });

  it('shows the same event on two calendars across the date line', () => {
    // Dinner on New Year's Eve in Tokyo is the morning of Dec 31 in Honolulu and Pago Pago.
    const dinner = zonedToEpochMs('2026-12-31', 18 * 60, TOKYO);
    expect(epochMsToZoned(dinner, HONOLULU)).toEqual({ date: '2026-12-30', minutes: 23 * 60 });
    expect(epochMsToZoned(dinner, PAGO_PAGO)).toEqual({ date: '2026-12-30', minutes: 22 * 60 });
    expect(epochMsToZoned(dinner, LA)).toEqual({ date: '2026-12-31', minutes: 60 });
    // Kiritimati and Honolulu share a clock but sit a calendar day apart.
    expect(epochMsToZoned(dinner, KIRITIMATI)).toEqual({ date: '2026-12-31', minutes: 23 * 60 });
    // Midnight in Tokyo on New Year's Day is still Dec 31 everywhere west of UTC.
    const newYear = zonedToEpochMs('2027-01-01', 0, TOKYO);
    expect(epochMsToZoned(newYear, HONOLULU)).toEqual({ date: '2026-12-31', minutes: 5 * 60 });
    expect(epochMsToZoned(newYear, PAGO_PAGO)).toEqual({ date: '2026-12-31', minutes: 4 * 60 });
    expect(epochMsToZoned(newYear, LA)).toEqual({ date: '2026-12-31', minutes: 7 * 60 });
  });
});

describe('Los Angeles DST, 2026', () => {
  describe('spring forward: Mar 8, 02:00 PST → 03:00 PDT', () => {
    const cases: [number, number, string][] = [
      [0, utc(2026, 3, 8, 8), 'midnight, still PST'],
      [119, utc(2026, 3, 8, 9, 59), 'last minute of PST'],
      [120, utc(2026, 3, 8, 10), '02:00 does not exist: moves to 03:00 PDT'],
      [150, utc(2026, 3, 8, 10, 30), '02:30 does not exist: moves to 03:30 PDT'],
      [179, utc(2026, 3, 8, 10, 59), '02:59 does not exist: moves to 03:59 PDT'],
      [180, utc(2026, 3, 8, 10), '03:00 PDT'],
      [210, utc(2026, 3, 8, 10, 30), '03:30 PDT'],
      [1440, utc(2026, 3, 9, 7), 'next midnight, PDT'],
    ];
    it.each(cases)('wall %i → %i (%s)', (minutes, ms) => {
      expect(zonedToEpochMs('2026-03-08', minutes, LA)).toBe(ms);
    });
    it('reads instants around the gap', () => {
      expect(epochMsToZoned(utc(2026, 3, 8, 9, 59), LA)).toEqual({ date: '2026-03-08', minutes: 119 });
      expect(epochMsToZoned(utc(2026, 3, 8, 10), LA)).toEqual({ date: '2026-03-08', minutes: 180 });
      expect(tzOffsetMinutes(utc(2026, 3, 8, 9, 59), LA)).toBe(-480);
      expect(tzOffsetMinutes(utc(2026, 3, 8, 10), LA)).toBe(-420);
      expect(zoneAbbrev(utc(2026, 3, 8, 9, 59), LA)).toBe('PST');
      expect(zoneAbbrev(utc(2026, 3, 8, 10), LA)).toBe('PDT');
    });
    it('makes the night an hour shorter in real time', () => {
      expect(zonedToEpochMs('2026-03-09', 0, LA) - zonedToEpochMs('2026-03-08', 0, LA)).toBe(23 * HOUR);
    });
  });

  describe('fall back: Nov 1, 02:00 PDT → 01:00 PST', () => {
    const cases: [number, number, string][] = [
      [0, utc(2026, 11, 1, 7), 'midnight, PDT'],
      [59, utc(2026, 11, 1, 7, 59), '00:59 PDT'],
      [60, utc(2026, 11, 1, 8), '01:00 happens twice: the earlier one (PDT)'],
      [90, utc(2026, 11, 1, 8, 30), '01:30 happens twice: the earlier one (PDT)'],
      [119, utc(2026, 11, 1, 8, 59), '01:59 happens twice: the earlier one (PDT)'],
      [120, utc(2026, 11, 1, 10), '02:00 PST'],
      [1440, utc(2026, 11, 2, 8), 'next midnight, PST'],
    ];
    it.each(cases)('wall %i → %i (%s)', (minutes, ms) => {
      expect(zonedToEpochMs('2026-11-01', minutes, LA)).toBe(ms);
    });
    it('reads both passes through 01:30', () => {
      expect(epochMsToZoned(utc(2026, 11, 1, 8, 30), LA)).toEqual({ date: '2026-11-01', minutes: 90 });
      expect(epochMsToZoned(utc(2026, 11, 1, 9, 30), LA)).toEqual({ date: '2026-11-01', minutes: 90 });
      expect(tzOffsetMinutes(utc(2026, 11, 1, 8, 59), LA)).toBe(-420);
      expect(tzOffsetMinutes(utc(2026, 11, 1, 9), LA)).toBe(-480);
      expect(zoneAbbrev(utc(2026, 11, 1, 8, 30), LA)).toBe('PDT');
      expect(zoneAbbrev(utc(2026, 11, 1, 9, 30), LA)).toBe('PST');
    });
    it('makes the night an hour longer in real time', () => {
      expect(zonedToEpochMs('2026-11-02', 0, LA) - zonedToEpochMs('2026-11-01', 0, LA)).toBe(25 * HOUR);
    });
  });

  it('moves the Tokyo ↔ Los Angeles gap from 17 h to 16 h', () => {
    expect(tzOffsetMinutes(utc(2026, 1, 15), TOKYO) - tzOffsetMinutes(utc(2026, 1, 15), LA)).toBe(17 * 60);
    expect(tzOffsetMinutes(utc(2026, 7, 15), TOKYO) - tzOffsetMinutes(utc(2026, 7, 15), LA)).toBe(16 * 60);
  });
});

describe('tzOffsetMinutes', () => {
  const jan = utc(2026, 1, 15, 12);
  const jul = utc(2026, 7, 15, 12);
  const cases: [string, number, number][] = [
    [TOKYO, 540, 540],
    [LA, -480, -420],
    [KOLKATA, 330, 330],
    ['Asia/Kathmandu', 345, 345],
    ['Pacific/Chatham', 825, 765],
    ['Australia/Sydney', 660, 600],
    ['Europe/London', 0, 60],
    [HONOLULU, -600, -600],
    [PAGO_PAGO, -660, -660],
    [KIRITIMATI, 840, 840],
    ['UTC', 0, 0],
  ];
  it.each(cases)('%s: %i in January, %i in July', (tz, inJan, inJul) => {
    expect(tzOffsetMinutes(jan, tz)).toBe(inJan);
    expect(tzOffsetMinutes(jul, tz)).toBe(inJul);
  });
});

describe('round trips across zones', () => {
  const zones = [TOKYO, LA, KOLKATA, 'Asia/Kathmandu', HONOLULU, PAGO_PAGO, KIRITIMATI, 'Europe/London', 'Australia/Sydney', 'Pacific/Chatham'];
  const start = utc(2025, 12, 1);
  const end = utc(2027, 2, 1);
  const step = 7 * HOUR + 13 * 60_000 + 17_000; // odd step, so instants land on every minute and hour

  it.each(zones)('instant → wall → instant in %s', (tz) => {
    for (let ms = start; ms < end; ms += step) {
      const wall = epochMsToZoned(ms, tz);
      const back = zonedToEpochMs(wall.date, wall.minutes, tz);
      const minute = Math.floor(ms / 60_000) * 60_000;
      if (back !== minute) {
        // Only the second pass through a repeated hour may map back to the first pass.
        expect(back).toBeLessThan(minute);
        expect(tzOffsetMinutes(back, tz)).toBeGreaterThan(tzOffsetMinutes(ms, tz));
      }
      expect(epochMsToZoned(back, tz)).toEqual(wall);
    }
  });

  it.each(zones)('wall → instant → wall in %s (except inside a spring-forward gap)', (tz) => {
    for (const date of datesInRange('2026-01-01', '2026-12-31')) {
      for (let minutes = 7; minutes < 1440; minutes += 97) {
        const ms = zonedToEpochMs(date, minutes, tz);
        const wall = epochMsToZoned(ms, tz);
        if (wall.date !== date || wall.minutes !== minutes) {
          // In a gap the wall time is pushed forward by the gap's length.
          const gap = tzOffsetMinutes(ms, tz) - tzOffsetMinutes(ms - 24 * HOUR, tz);
          expect(gap).toBeGreaterThan(0);
          expect(daysBetween(date, wall.date) * 1440 + wall.minutes - minutes).toBe(gap);
        }
      }
    }
  });

  it('Tokyo → Los Angeles → Tokyo keeps the wall time for every hour of the trip', () => {
    for (const date of datesInRange('2026-12-22', '2027-01-04')) {
      for (let minutes = 0; minutes < 1440; minutes += 15) {
        const ms = zonedToEpochMs(date, minutes, TOKYO);
        const there = epochMsToZoned(ms, LA);
        expect(zonedToEpochMs(there.date, there.minutes, LA)).toBe(ms);
        // LA is 17 h behind Tokyo all winter
        expect(daysBetween(there.date, date) * 1440 + minutes - there.minutes).toBe(17 * 60);
      }
    }
  });
});

describe('nowInZone', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reads a given instant', () => {
    expect(nowInZone(TOKYO, utc(2026, 12, 30, 8))).toEqual({ date: '2026-12-30', minutes: 1020 });
    expect(nowInZone(LA, utc(2026, 12, 30, 8))).toEqual({ date: '2026-12-30', minutes: 0 });
    expect(nowInZone(HONOLULU, utc(2026, 12, 31, 9))).toEqual({ date: '2026-12-30', minutes: 1380 });
  });

  it('defaults to the current time', () => {
    vi.useFakeTimers();
    vi.setSystemTime(utc(2026, 12, 5, 3, 21));
    expect(nowInZone(TOKYO)).toEqual({ date: '2026-12-05', minutes: 12 * 60 + 21 });
    expect(nowInZone(LA)).toEqual({ date: '2026-12-04', minutes: 19 * 60 + 21 });
  });
});

describe('localZone', () => {
  it('names a zone Intl accepts', () => {
    const tz = localZone();
    expect(tz).toMatch(/^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)*$/);
    expect(() => tzOffsetMinutes(Date.now(), tz)).not.toThrow();
  });
  it('follows the TZ the tests run under', () => {
    if (process.env.TZ) expect(localZone()).toBe(process.env.TZ);
  });
});

describe('zoneAbbrev', () => {
  const winter = utc(2026, 12, 30, 8);
  const summer = utc(2026, 7, 15, 12);
  const cases: [string, number, string][] = [
    [TOKYO, winter, 'JST'],
    [TOKYO, summer, 'JST'],
    [LA, winter, 'PST'],
    [LA, summer, 'PDT'],
    ['America/New_York', winter, 'EST'],
    [HONOLULU, winter, 'HST'],
    [KOLKATA, winter, 'IST'],
    ['Europe/London', winter, 'GMT'],
    ['Europe/London', summer, 'BST'],
    ['Australia/Sydney', winter, 'AEDT'],
    ['Australia/Sydney', summer, 'AEST'],
    ['UTC', winter, 'UTC'],
    ['Etc/GMT-9', winter, 'GMT+9'],
    ['Etc/GMT+5', winter, 'GMT-5'],
    ['Asia/Kathmandu', winter, 'GMT+5:45'],
  ];
  it.each(cases)('%s at %i → %s', (tz, ms, name) => {
    expect(zoneAbbrev(ms, tz)).toBe(name);
  });

  it('always gives letters or a GMT offset', () => {
    for (const tz of ['Asia/Seoul', 'Asia/Shanghai', PAGO_PAGO, KIRITIMATI, 'America/St_Johns', 'Pacific/Chatham']) {
      expect(zoneAbbrev(winter, tz)).toMatch(/^(?:[A-Z][A-Za-z]{1,5}|GMT[+-]\d{1,2}(?::\d{2})?)$/);
    }
  });
});

describe('invalid zones', () => {
  const bad = ['Mars/Olympus_Mons', 'Asia/Tokio', 'not a zone', ''];
  it.each(bad)('%j throws a RangeError naming the zone', (tz) => {
    expect(() => tzOffsetMinutes(0, tz)).toThrow(RangeError);
    expect(() => epochMsToZoned(0, tz)).toThrow(RangeError);
    expect(() => zonedToEpochMs('2026-12-30', 0, tz)).toThrow(RangeError);
    expect(() => nowInZone(tz)).toThrow(RangeError);
    expect(() => zoneAbbrev(0, tz)).toThrow(RangeError);
    expect(() => tzOffsetMinutes(0, tz)).toThrow(tz === '' ? /IANA/ : tz);
  });
});
