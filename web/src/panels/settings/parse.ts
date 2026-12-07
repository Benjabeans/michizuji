/**
 * Reading what people type into the panels: coordinates and map links, amounts, nights, time
 * zones. Pure functions, no React.
 */
import { PAINTS } from '@shared';
import type { Category, DayPart, Minutes, Paint } from '@shared';

export interface LatLng {
  lat: number;
  lng: number;
}

/** One reading of a typed value, or what to tell the person when it can't be read. */
export type Read<T> = { ok: true; value: T } | { ok: false; error: string };

const NUM = String.raw`[-+]?(?:\d+(?:\.\d+)?|\.\d+)`;
const BARE = new RegExp(String.raw`^\(?\s*(${NUM})\s*(?:,\s*|\s+)(${NUM})\s*\)?$`);
const PAIR = new RegExp(String.raw`^\s*(${NUM})\s*,\s*(${NUM})\s*$`);
const DATA_PAIR = new RegExp(String.raw`!3d(${NUM})!4d(${NUM})`, 'g');
const AT_PAIR = new RegExp(String.raw`@(${NUM}),(${NUM})`);

function inRange(lat: number, lng: number): LatLng | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

function fold(text: string): string {
  // NFKC turns full-width digits and commas into ASCII.
  return text.normalize('NFKC').trim();
}

/** True for text that looks like a web address rather than numbers. */
export function looksLikeUrl(text: string): boolean {
  const s = fold(text).toLowerCase();
  return /^https?:\/\//.test(s) || /^(www\.)?(google\.[a-z.]+|maps\.google\.[a-z.]+|maps\.app\.goo\.gl|goo\.gl)\//.test(s);
}

/** Google's short share links, which carry no coordinates until a browser follows them. */
export function isShortMapsLink(text: string): boolean {
  return /^(https?:\/\/)?(maps\.app\.goo\.gl|goo\.gl\/maps|g\.co\/kgs)\//i.test(fold(text));
}

function decode(s: string): string {
  try {
    return decodeURIComponent(s.replace(/\+/g, ' '));
  } catch {
    return s;
  }
}

/** Coordinates in a q=, query= or ll= parameter of a URL. */
function fromQuery(url: string): LatLng | null {
  for (const m of url.matchAll(/[?&](?:q|query|ll)=([^&#]*)/gi)) {
    const pair = PAIR.exec(decode(m[1]!));
    if (pair) return inRange(Number(pair[1]), Number(pair[2]));
  }
  return null;
}

/**
 * Coordinates from "35.6812, 139.7671", "35.6812 139.7671", or a Google Maps URL holding
 * `!3dLAT!4dLNG` (the place itself, preferred), `q=lat,lng` / `query=lat,lng`, or `@lat,lng`
 * (where the map was looking). Null when there are none, or they are out of range.
 */
export function parseLatLng(text: string): LatLng | null {
  const s = fold(text);
  if (s === '') return null;
  if (!looksLikeUrl(s)) {
    const m = BARE.exec(s);
    return m ? inRange(Number(m[1]), Number(m[2])) : null;
  }
  // The last !3d…!4d… pair in the data part is the place's own position.
  const pairs = [...s.matchAll(DATA_PAIR)];
  const last = pairs.at(-1);
  if (last) return inRange(Number(last[1]), Number(last[2]));
  const q = fromQuery(s);
  if (q) return q;
  const at = AT_PAIR.exec(s);
  return at ? inRange(Number(at[1]), Number(at[2])) : null;
}

/** What the paste field does with its text: coordinates and how they were set, or why not. */
export function readLocation(text: string): Read<(LatLng & { located: 'link' | 'manual' }) | null> {
  if (fold(text) === '') return { ok: true, value: null };
  if (isShortMapsLink(text)) return { ok: false, error: 'Open the link and copy the long address from the browser.' };
  const at = parseLatLng(text);
  if (!at) {
    return looksLikeUrl(text)
      ? { ok: false, error: 'This link holds no coordinates. Open it and copy the long address from the browser.' }
      : { ok: false, error: 'Use latitude and longitude, such as 35.6812, 139.7671, or a Google Maps link.' };
  }
  return { ok: true, value: { ...at, located: looksLikeUrl(text) ? 'link' : 'manual' } };
}

/** https://www.google.com/maps/search/?api=1&query=<lat>,<lng> */
export function googleMapsLink(lat: number, lng: number): string {
  return `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
}

/**
 * An amount of money: "24,200", "110.50", "$110", "12,50". Empty is null (no cost). Grouping
 * commas must come in threes; a single comma before one or two digits is a decimal comma.
 */
export function readAmount(text: string): Read<number | null> {
  const bad = { ok: false, error: 'Use a number, such as 24,200 or 110.50. Clear it for no cost.' } as const;
  let s = fold(text).replace(/\s+/g, '');
  if (s === '') return { ok: true, value: null };
  s = s.replace(/^[$¥€£]|[$¥€£円]$/g, '');
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, '');
  else if (/^\d+,\d{1,2}$/.test(s)) s = s.replace(',', '.');
  if (!/^(\d+(\.\d*)?|\.\d+)$/.test(s)) return bad;
  const n = Math.round(Number(s) * 100) / 100;
  return Number.isFinite(n) ? { ok: true, value: n } : bad;
}

/** 24200 → "24,200", 110.5 → "110.50". */
export function amountText(n: number): string {
  const whole = Number.isInteger(n);
  return n.toLocaleString('en-US', { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 });
}

export const MAX_NIGHTS = 365;

/** "2", "2 nights" → 2. A whole number from 1. */
export function readNights(text: string): Read<number> {
  const m = /^(\d+)\s*(nights?)?$/i.exec(fold(text));
  const n = m ? Number(m[1]) : NaN;
  if (!(n >= 1 && n <= MAX_NIGHTS)) return { ok: false, error: `Use a whole number of nights, from 1 to ${MAX_NIGHTS}.` };
  return { ok: true, value: n };
}

/** An IANA zone as the browser knows it, in its own spelling ("asia/tokyo" → "Asia/Tokyo"). Null when unknown. */
export function canonicalZone(text: string): string | null {
  const s = fold(text).replace(/\s+/g, '_');
  if (s === '') return null;
  try {
    return new Intl.DateTimeFormat('en', { timeZone: s }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

/** Up to `max` zone names containing what was typed ("tokyo" → Asia/Tokyo). */
export function zoneMatches(text: string, zones: readonly string[], max = 4): string[] {
  const q = fold(text).toLowerCase().replace(/\s+/g, '_');
  if (q.length < 2) return [];
  const starts = zones.filter((z) => z.toLowerCase().split('/').some((part) => part.startsWith(q)));
  const has = zones.filter((z) => z.toLowerCase().includes(q) && !starts.includes(z));
  return [...starts, ...has].slice(0, max);
}

/**
 * A start for a new part that no other part has: an hour after the last part, else the first
 * free whole hour, else the first free quarter hour.
 */
export function nextPartStart(parts: readonly DayPart[]): Minutes {
  const used = new Set(parts.map((p) => p.from));
  if (parts.length === 0) return 6 * 60;
  const last = Math.max(...parts.map((p) => p.from));
  const hourAfter = (Math.floor(last / 60) + 1) * 60;
  const tries: Minutes[] = [];
  for (let t = hourAfter; t < 1440; t += 60) tries.push(t);
  for (let t = 0; t < 1440; t += 60) tries.push(t);
  for (let t = 0; t < 1440; t += 15) tries.push(t);
  for (let t = 0; t < 1440; t += 1) tries.push(t);
  return tries.find((t) => !used.has(t)) ?? 0;
}

/** The first paint no category has yet, in the guide's order; the least used one when all are taken. */
export function firstUnusedPaint(categories: readonly Category[]): Paint {
  const count = (p: Paint) => categories.filter((c) => c.paint === p).length;
  return [...PAINTS].sort((a, b) => count(a) - count(b))[0]!;
}
