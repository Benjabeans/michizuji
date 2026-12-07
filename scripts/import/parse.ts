/** Small text helpers for the sheet import: costs, clock times, spelling, slugs. */

export interface ParsedCost {
  amount: number;
  currency: string;
  /** True when the text says so ("/Person", "pp"). */
  perPerson: boolean;
}

/** "45 USD", "45USD", "Cost $12/Person", "(99.5USD/Person)", "¥3,000", "3000円". */
export function parseCost(text: string): ParsedCost | null {
  const perPerson = /\/\s*person|per\s+person|\bpp\b/i.test(text);
  const num = (s: string): number => Number(s.replace(/,/g, ''));
  let m = /\$\s*(\d[\d,]*(?:\.\d+)?)/.exec(text);
  if (m) return { amount: num(m[1]!), currency: 'USD', perPerson };
  m = /(\d[\d,]*(?:\.\d+)?)\s*(USD|JPY|EUR)\b/i.exec(text);
  if (m) return { amount: num(m[1]!), currency: m[2]!.toUpperCase(), perPerson };
  m = /[¥￥]\s*(\d[\d,]*)|(\d[\d,]*)\s*円/.exec(text);
  if (m) return { amount: num(m[1] ?? m[2]!), currency: 'JPY', perPerson };
  return null;
}

/** "6AM", "3:30PM", "17:00", "9am" → minutes after midnight. Null when it is not a time. */
export function parseClock(text: string): number | null {
  const m = /^\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*$/i.exec(text);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  const ampm = m[3]?.toLowerCase();
  if (!ampm && m[2] === undefined) return null; // a bare number is not a time
  if (ampm === 'pm' && h < 12) h += 12;
  if (ampm === 'am' && h === 12) h = 0;
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

/** Collapses runs of whitespace and trims. */
export function cleanText(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** Replaces whole words from the table, keeping the case of the first letter. */
export function fixSpelling(text: string, table: Record<string, string>): string {
  let out = text;
  for (const [wrong, right] of Object.entries(table)) {
    out = out.replace(new RegExp(`\\b${wrong.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi'), (found) =>
      found[0] === found[0]!.toUpperCase() ? right[0]!.toUpperCase() + right.slice(1) : right[0]!.toLowerCase() + right.slice(1),
    );
  }
  return out;
}

/** Lowercase ASCII words joined by hyphens, for ids. */
export function slug(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
