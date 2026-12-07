import type { CSSProperties } from 'react';

/** The ✕ used for clashes and errors: 2px strokes, square ends. Decorative unless given a label. */
export function XGlyph({ className = 'size-2', style, label }: { className?: string; style?: CSSProperties; label?: string }) {
  return (
    <svg
      viewBox="0 0 8 8"
      className={`shrink-0 ${className}`}
      style={style}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="square"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <path d="M1.2 1.2l5.6 5.6M6.8 1.2l-5.6 5.6" />
    </svg>
  );
}

/** Red ✕ marks (8px, 2px stroke) centred on the four corners of the parent, which must be positioned. */
export function XMarks() {
  const at: CSSProperties[] = [
    { left: -4, top: -4 },
    { right: -4, top: -4 },
    { left: -4, bottom: -4 },
    { right: -4, bottom: -4 },
  ];
  return (
    <>
      {at.map((style, i) => (
        <XGlyph key={i} className="xmark" style={style} />
      ))}
    </>
  );
}

/** ▲ ▼ • for better, worse and neutral differences; the text beside it carries the meaning. */
export function DeltaGlyph({ tone }: { tone: 'good' | 'bad' | 'neutral' }) {
  if (tone === 'neutral')
    return (
      <span className="w-2.5 shrink-0 text-center text-text-2" aria-hidden>
        •
      </span>
    );
  return (
    <svg viewBox="0 0 10 10" className={`size-2.5 shrink-0 ${tone === 'good' ? 'text-ok' : 'text-danger'}`} aria-hidden>
      <path d={tone === 'good' ? 'M5 1.5L9 8.5H1z' : 'M5 8.5L1 1.5h8z'} fill="currentColor" />
    </svg>
  );
}
