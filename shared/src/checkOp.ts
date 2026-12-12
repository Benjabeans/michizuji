/**
 * Checks the shape of edits and trips that come from outside: a batch of ops from a browser on
 * the live connection, or a whole trip uploaded to the server. Editors are trusted with the
 * plan, not with the server, so before an op reaches `applyOp` every field must be the type
 * types.ts gives it, with nothing extra, and within sane lengths.
 *
 * This is about shape only. Whether the result makes sense (a part that exists, a date that is
 * real, a backup of an event that is there) is for `applyOp`'s own tidying and `validateState`.
 */
import type { Op } from './ops.ts';
import { MAX_BATCH_OPS } from './sync.ts';
import { PAINTS, ROUTE_MODES } from './types.ts';
import type { TripState } from './types.ts';

export type OpsCheck = { ok: true; ops: Op[] } | { ok: false; error: string };
export type StateCheck = { ok: true; state: TripState } | { ok: false; error: string };

/** Names, titles, labels, addresses, booking references, the words on a route leg. */
const MAX_TEXT = 2000;
const MAX_NOTES = 20_000;
const MAX_URL = 8000;
/** Order keys grow by a digit at most each time something is put between two neighbours. */
const MAX_POS = 1000;
const MAX_ZONE = 100;
const MAX_CURRENCY = 16;
const MAX_DUE = 100;
const MAX_COLOR = 32;
/** A route leg's path. route.ts keeps up to 60 000 characters; this only stops the absurd. */
const MAX_PATH = 200_000;
const MAX_PARTS = 100;
const MAX_CATEGORIES = 200;
const MAX_LEGS = 100;
/** Minutes of any kind: about 69 days either way. Ranges that matter are the model's to check. */
const MAX_MINUTES = 100_000;
const MAX_NIGHTS = 10_000;

/**
 * Ids made by `newId` ('ev' + 16 of 0-9a-z), by the sheet import ('pl-tokyo-station',
 * 'ev-j11-lunch') and by upgrade.ts ('ev-x-from-2'), and the fixed part and category ids.
 */
const ID_RE = /^[A-Za-z0-9_-]{1,100}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** True for an id that is safe as a key of a plain object and in a page: never `__proto__`, `toString` and the like. */
export function isSafeId(value: unknown): value is string {
  return typeof value === 'string' && ID_RE.test(value) && !Object.hasOwn(Object.prototype, value) && value !== 'prototype';
}

class Bad extends Error {}

type Check = (value: unknown, path: string) => void;

function fail(path: string, problem: string): never {
  throw new Bad(`${path} ${problem}`);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function text(max: number): Check {
  return (value, path) => {
    if (typeof value !== 'string') fail(path, 'should be text');
    if (value.length > max) fail(path, `is longer than ${max} characters`);
  };
}

function num(min: number, max: number): Check {
  return (value, path) => {
    if (typeof value !== 'number' || !Number.isFinite(value)) fail(path, 'should be a number');
    if (value < min || value > max) fail(path, `should be between ${min} and ${max}`);
  };
}

const bool: Check = (value, path) => {
  if (typeof value !== 'boolean') fail(path, 'should be true or false');
};

const onlyTrue: Check = (value, path) => {
  if (value !== true) fail(path, 'should be true or left out');
};

const id: Check = (value, path) => {
  if (!isSafeId(value)) fail(path, 'is not a valid id');
};

const date: Check = (value, path) => {
  if (typeof value !== 'string' || !DATE_RE.test(value)) fail(path, 'should be a date (YYYY-MM-DD)');
};

function oneOf(values: readonly string[]): Check {
  return (value, path) => {
    if (typeof value !== 'string' || !values.includes(value)) fail(path, `should be one of ${values.join(', ')}`);
  };
}

function nullable(check: Check): Check {
  return (value, path) => {
    if (value !== null) check(value, path);
  };
}

function list(check: Check, max: number): Check {
  return (value, path) => {
    if (!Array.isArray(value)) fail(path, 'should be a list');
    if (value.length > max) fail(path, `has more than ${max} entries`);
    for (let i = 0; i < value.length; i++) check(value[i], `${path}[${i}]`);
  };
}

/**
 * A plain object with every `required` field, any of the `optional` ones, and nothing else. An
 * optional field set to undefined counts as left out (JSON never carries one).
 */
function shape(required: Record<string, Check>, optional: Record<string, Check> = {}): Check {
  const requiredKeys = Object.keys(required);
  return (value, path) => {
    if (!isPlainObject(value)) fail(path, 'should be an object');
    for (const key of requiredKeys) {
      if (value[key] === undefined) fail(`${path}.${key}`, 'is missing');
      required[key]!(value[key], `${path}.${key}`);
    }
    for (const key of Object.keys(value)) {
      if (Object.hasOwn(required, key)) continue;
      if (!Object.hasOwn(optional, key)) fail(path, `has an unknown field "${key.slice(0, 40)}"`);
      if (value[key] !== undefined) optional[key]!(value[key], `${path}.${key}`);
    }
  };
}

/** Every field of a shape, each optional: a patch. */
function patchOf(fields: Record<string, Check>): Check {
  return shape({}, fields);
}

/** A record keyed by id (or by date), each entry checked. */
function record(key: Check, entry: Check): Check {
  return (value, path) => {
    if (!isPlainObject(value)) fail(path, 'should be an object');
    for (const k of Object.keys(value)) {
      key(k, `${path} key "${k.slice(0, 40)}"`);
      entry(value[k], `${path}["${k}"]`);
    }
  };
}

const minutes = num(-MAX_MINUTES, MAX_MINUTES);
const coordinate = num(-1000, 1000);

const money = shape({ amount: num(-1e15, 1e15), currency: text(MAX_CURRENCY), perPerson: bool });

const booking = shape({
  status: oneOf(['none', 'needed', 'opens', 'booked']),
  dueAt: nullable(text(MAX_DUE)),
  ref: text(MAX_TEXT),
  party: nullable(num(-1e6, 1e6)),
  note: text(MAX_NOTES),
});

const routeLeg = shape({
  mode: oneOf(ROUTE_MODES),
  line: text(MAX_TEXT),
  code: text(MAX_TEXT),
  toward: text(MAX_TEXT),
  operator: text(MAX_TEXT),
  from: text(MAX_TEXT),
  to: text(MAX_TEXT),
  start: minutes,
  end: minutes,
  stops: num(-1e5, 1e5),
  color: nullable(text(MAX_COLOR)),
  path: text(MAX_PATH),
});

const spot = shape({ lat: coordinate, lng: coordinate });

const eventRoute = shape({ source: oneOf(['transitous']), date, from: spot, to: spot, legs: list(routeLeg, MAX_LEGS) });

const transport = shape({
  kind: oneOf(['route', 'own']),
  title: text(MAX_TEXT),
  start: nullable(minutes),
  end: nullable(minutes),
  estMin: nullable(minutes),
  route: nullable(eventRoute),
  cost: nullable(money),
  booking,
  notes: text(MAX_NOTES),
});

const dayPart = shape({ id, name: text(MAX_TEXT), from: minutes });
const category = shape({ id, name: text(MAX_TEXT), paint: oneOf(PAINTS) });
const parts = list(dayPart, MAX_PARTS);
const categories = list(category, MAX_CATEGORIES);

const tripFields = {
  name: text(MAX_TEXT),
  tz: text(MAX_ZONE),
  startDate: date,
  endDate: date,
  currency: text(MAX_CURRENCY),
  usesParts: bool,
};
const trip = shape({ id, ...tripFields, parts, categories });
const tripPatch = patchOf(tripFields);

const dayText = { label: text(MAX_TEXT), notes: text(MAX_NOTES) };
const day = shape({ date, ...dayText }, { outbound: transport });
const dayPatch = patchOf({ ...dayText, outbound: nullable(transport) });

const eventFields = {
  date,
  pos: text(MAX_POS),
  partId: nullable(id),
  start: nullable(minutes),
  end: nullable(minutes),
  estMin: nullable(minutes),
  title: text(MAX_TEXT),
  categoryId: nullable(id),
  placeId: nullable(id),
  backupOf: nullable(id),
  cost: nullable(money),
  booking,
  url: text(MAX_URL),
  notes: text(MAX_NOTES),
};
const tripEvent = shape({ id, ...eventFields }, { flexible: onlyTrue, inbound: transport });
// `flexible: false` fixes the start again. revertOps writes null for "it had none", which the
// reducer reads the same way.
const eventPatch = patchOf({ ...eventFields, flexible: nullable(bool), inbound: nullable(transport) });

const placeFields = {
  name: text(MAX_TEXT),
  nameLocal: text(MAX_TEXT),
  lat: nullable(coordinate),
  lng: nullable(coordinate),
  address: text(MAX_TEXT),
  url: text(MAX_URL),
  notes: text(MAX_NOTES),
  located: oneOf(['none', 'search', 'link', 'manual']),
};
const place = shape({ id, ...placeFields });
const placePatch = patchOf(placeFields);

const stayFields = {
  name: text(MAX_TEXT),
  placeId: nullable(id),
  checkIn: date,
  nights: num(-MAX_NIGHTS, MAX_NIGHTS),
  cost: nullable(money),
  url: text(MAX_URL),
  notes: text(MAX_NOTES),
};
const stay = shape({ id, ...stayFields });
const stayPatch = patchOf(stayFields);

const tripState = shape({
  trip,
  days: record(date, day),
  events: record(id, tripEvent),
  places: record(id, place),
  stays: record(id, stay),
});

const OPS = new Map<string, Check>([
  ['trip.patch', shape({ t: text(20), patch: tripPatch })],
  ['parts.set', shape({ t: text(20), parts })],
  ['categories.set', shape({ t: text(20), categories })],
  ['day.patch', shape({ t: text(20), date, patch: dayPatch })],
  ['event.put', shape({ t: text(20), event: tripEvent })],
  ['event.patch', shape({ t: text(20), id, patch: eventPatch })],
  ['event.delete', shape({ t: text(20), id })],
  ['event.promote', shape({ t: text(20), id })],
  ['place.put', shape({ t: text(20), place })],
  ['place.patch', shape({ t: text(20), id, patch: placePatch })],
  ['place.delete', shape({ t: text(20), id })],
  ['stay.put', shape({ t: text(20), stay })],
  ['stay.patch', shape({ t: text(20), id, patch: stayPatch })],
  ['stay.delete', shape({ t: text(20), id })],
]);

function checkOp(value: unknown, path: string): void {
  if (!isPlainObject(value)) fail(path, 'should be an object');
  const check = typeof value.t === 'string' ? OPS.get(value.t) : undefined;
  if (!check) fail(`${path}.t`, 'is not a known op');
  check(value, path);
}

/** Checks a batch of ops from outside: a non-empty list of at most MAX_BATCH_OPS well-formed ops. */
export function checkOps(raw: unknown): OpsCheck {
  try {
    if (!Array.isArray(raw)) fail('ops', 'should be a list');
    if (raw.length === 0) fail('ops', 'is empty');
    if (raw.length > MAX_BATCH_OPS) fail('ops', `has more than ${MAX_BATCH_OPS} ops`);
    for (let i = 0; i < raw.length; i++) checkOp(raw[i], `ops[${i}]`);
    return { ok: true, ops: raw as Op[] };
  } catch (e) {
    if (e instanceof Bad) return { ok: false, error: e.message };
    throw e;
  }
}

/** Checks a whole trip from outside, before `validateState` looks at whether it holds together. */
export function checkState(raw: unknown): StateCheck {
  try {
    tripState(raw, 'state');
    return { ok: true, state: raw as TripState };
  } catch (e) {
    if (e instanceof Bad) return { ok: false, error: e.message };
    throw e;
  }
}
