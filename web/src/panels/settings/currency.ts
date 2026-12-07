/** The short list of currencies offered, plus whatever the trip or a cost already uses. */
export const CURRENCIES: { code: string; name: string }[] = [
  { code: 'USD', name: 'US dollar' },
  { code: 'JPY', name: 'Japanese yen' },
  { code: 'EUR', name: 'Euro' },
  { code: 'GBP', name: 'British pound' },
  { code: 'CAD', name: 'Canadian dollar' },
  { code: 'AUD', name: 'Australian dollar' },
];

/** The short list with any extra codes added at the end. */
export function currencyChoices(...extra: string[]): { code: string; name: string }[] {
  const out = [...CURRENCIES];
  for (const code of extra) if (code && !out.some((c) => c.code === code)) out.push({ code, name: '' });
  return out;
}
