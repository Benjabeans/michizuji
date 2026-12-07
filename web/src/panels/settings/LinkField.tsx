import { ArrowUpRight } from 'lucide-react';
import { AttrRow, Field } from '../../ui/index.ts';

function webAddress(text: string): string | null {
  try {
    const url = new URL(text.trim());
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

/** A link bound to the store, with "Open" beside it once it is a web address. */
export function LinkField({ id, value, onValue, last = false }: { id: string; value: string; onValue: (url: string) => void; last?: boolean }) {
  const href = webAddress(value);
  return (
    <AttrRow label="Link" labelFor={id} last={last}>
      <Field id={id} type="url" inputMode="url" autoComplete="off" spellCheck={false} placeholder="https://" value={value} onChange={(e) => onValue(e.target.value)} className="w-56" />
      {href && (
        <a className="link inline-flex shrink-0 items-center gap-0.5" href={href} target="_blank" rel="noopener" aria-label="Open the link in a new tab">
          Open
          <ArrowUpRight className="size-3.5" aria-hidden />
        </a>
      )}
    </AttrRow>
  );
}
