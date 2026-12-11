import { useId, type ReactNode, type Ref } from 'react';
import { X } from 'lucide-react';
import { IconButton } from './IconButton.tsx';
import { GhostType, Texture } from './Detail.tsx';

/**
 * The 40px dark title strip of a panel: a fine hatch block, `// Title` in Grotesk 500 13px, any
 * controls (`children`), and a white outline-circle close button when `onClose` is given.
 */
export function SheetHeader({
  title,
  onClose,
  closeLabel = 'Close',
  id,
  headingRef,
  children,
  className = '',
}: {
  title: string;
  onClose?: () => void;
  closeLabel?: string;
  id?: string;
  headingRef?: Ref<HTMLHeadingElement>;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div className={`on-strip relative isolate flex h-10 shrink-0 items-center gap-2.5 pr-1.5 ${className}`}>
      <Texture kind="sheet" />
      <span className="hatch-block" aria-hidden />
      <h2 id={id} ref={headingRef} tabIndex={headingRef ? -1 : undefined} className="min-w-0 truncate font-display text-[13px] font-medium">
        <span aria-hidden>// </span>
        {title}
      </h2>
      <span className="flex-1" />
      {children}
      {onClose && (
        // The button latches pressed as it closes, so the panel's exit wipe carries it out pressed.
        <IconButton
          label={closeLabel}
          size={26}
          onClick={(e) => {
            const button = e.currentTarget;
            button.dataset.pressed = '';
            onClose();
            // If the header outlives the click (nothing closed), let the button go.
            requestAnimationFrame(() => delete button.dataset.pressed);
          }}
          tone="strip"
        >
          <X />
        </IconButton>
      )}
    </div>
  );
}

/**
 * A panel (sheet): the `// Kind` strip, a title block (breadcrumb with `/` between segments,
 * display title, body-l subtitle), the body, then the actions row (left-aligned, one primary) and
 * a mono edge serial pinned at the bottom. It wipes in from the left; put it in an ExitGhost
 * (as the first child) to wipe it back out. `serial` must be real data (a booking reference, an
 * edit time), never invented. `ghost` sets a real name as ghost type behind the title block's
 * right half; `filler` puts a contour corner in the empty space below short content. `head`
 * draws the title block itself (it must put `titleId` on its heading); `flush` hands the body
 * the whole width and the height that is left, with no padding, to lay out as it likes.
 */
export function SheetFrame({
  kind,
  crumb,
  title,
  sub,
  ghost,
  head,
  flush = false,
  headerExtra,
  actions,
  serial,
  filler = false,
  onClose,
  closeLabel,
  headingRef,
  className = '',
  children,
}: {
  kind: string;
  crumb?: ReactNode;
  title?: ReactNode;
  sub?: ReactNode;
  ghost?: string;
  head?: (titleId: string) => ReactNode;
  flush?: boolean;
  headerExtra?: ReactNode;
  actions?: ReactNode;
  serial?: ReactNode;
  filler?: boolean;
  onClose?: () => void;
  closeLabel?: string;
  headingRef?: Ref<HTMLHeadingElement>;
  className?: string;
  children?: ReactNode;
}) {
  const id = useId();
  return (
    <section
      aria-labelledby={`${id}-kind ${id}-title`}
      data-exit="wipe"
      className={`wipe relative flex h-full min-h-0 flex-col overflow-x-clip bg-card ${className}`}
    >
      <SheetHeader title={kind} id={`${id}-kind`} onClose={onClose} closeLabel={closeLabel} headingRef={headingRef}>
        {headerExtra}
      </SheetHeader>
      {/* Its scroll stops at its ends, and never carries on into the page behind it. */}
      <div className="scroll-thin flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain">
        {head ? (
          head(`${id}-title`)
        ) : (
          <div className="relative isolate shrink-0 overflow-hidden px-4 pt-4">
            {ghost && (
              // Right half only, so the outline never sits under the title or subtitle.
              <span className="pointer-events-none absolute inset-y-0 right-0 w-1/2 overflow-hidden" aria-hidden>
                <GhostType className="right-[-6px] bottom-[-0.2em]">{ghost}</GhostType>
              </span>
            )}
            {crumb && <p className="text-[11.5px] leading-[1.35] text-text-2">{crumb}</p>}
            <h3 id={`${id}-title`} className="mt-0.5 font-display text-[24px] leading-[1.1] font-semibold tracking-[-0.01em]">
              {title}
            </h3>
            {sub && <div className="mt-1 text-[14px] text-text-2">{sub}</div>}
          </div>
        )}
        <div className={flush ? 'flex shrink-0 grow flex-col' : 'shrink-0 px-4 pt-4 pb-4'}>{children}</div>
        {filler && (
          <div className="relative isolate min-h-40 flex-1">
            <Texture kind="corner" small mat />
          </div>
        )}
      </div>
      {(actions || serial) && (
        <div className="shrink-0 border-t border-rule">
          {actions && <div className="flex flex-wrap items-center gap-2 px-4 pt-4 pb-3">{actions}</div>}
          {serial && <p className={`flex flex-wrap gap-x-4 px-4 pb-2 font-mono text-[10.5px] tracking-[0.02em] text-text-2 ${actions ? '' : 'pt-2'}`}>{serial}</p>}
          {actions && !serial && <div className="h-1" />}
        </div>
      )}
    </section>
  );
}
