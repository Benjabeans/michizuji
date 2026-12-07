import { useRef, type KeyboardEvent } from 'react';
import { Check } from 'lucide-react';
import { PAINTS, PAINT_LABEL, type Paint } from '../../ui/index.ts';

/**
 * The 10 paints as square swatches in a radio group. The chosen one carries an ink frame and a
 * ✓, not only its colour. Arrow keys, Home and End move the choice, as in any radio group.
 */
export function PaintPicker({ label, value, onChange, className = '' }: { label: string; value: Paint; onChange: (p: Paint) => void; className?: string }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const at = PAINTS.indexOf(value);

  const go = (i: number) => {
    const n = PAINTS.length;
    const k = ((i % n) + n) % n;
    onChange(PAINTS[k]!);
    refs.current[k]?.focus();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (step !== undefined) go(at + step);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(PAINTS.length - 1);
    else return;
    e.preventDefault();
  };

  return (
    <div role="radiogroup" aria-label={label} onKeyDown={onKeyDown} className={`grid w-max grid-cols-5 lg:grid-cols-10 ${className}`}>
      {PAINTS.map((p, i) => {
        const on = p === value;
        return (
          <button
            key={p}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={PAINT_LABEL[p]}
            title={PAINT_LABEL[p]}
            tabIndex={on ? 0 : -1}
            data-color={p}
            onClick={() => onChange(p)}
            className="group grid size-11 place-items-center lg:size-8"
          >
            <span
              className={`grid size-6 place-items-center bg-paint lg:size-5 ${
                on ? 'outline-[1.5px] outline-offset-2 outline-ink outline-solid' : 'group-hover:outline-1 group-hover:outline-offset-2 group-hover:outline-rule-strong group-hover:outline-solid'
              }`}
            >
              {on && <Check className="size-3 text-card" strokeWidth={3} aria-hidden />}
            </span>
          </button>
        );
      })}
    </div>
  );
}
