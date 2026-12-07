import { Component, createRef, type ReactNode } from 'react';

/** Exits are skipped under reduced motion: the content just goes. */
export function reducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** A little over the longest exit animation in styles.css (Motion), so a copy never lingers. */
const EXIT_MS = 200;

interface Props {
  /** A stable key for what is showing, or null for nothing. Any change plays the exit on the old frame. */
  id: string | null;
  /** Classes for the layer the leaving copy is drawn in. Position it like the live content. */
  layerClassName: string;
  children: ReactNode;
}

interface Snapshot {
  node: HTMLElement;
  scroll: [index: number, top: number][];
  closing: boolean;
}

/**
 * Exit animations for surfaces React unmounts (panels and sheets). Right before the content goes
 * away or is replaced, a frozen copy of its last frame is put in a layer under the live content
 * and plays the exit, then is removed. Elements opt in with `data-exit`: `wipe` retracts right to
 * left (the panel wipe in reverse), `fade` fades out, and `backdrop` fades out too but is dropped
 * when one surface replaces another. The copy is inert and hidden from assistive tech, so state
 * and focus move on at once; only the picture lingers.
 *
 * Copying the DOM, rather than keeping the React tree mounted, means the exit always shows what
 * the user last saw, even when the data behind it is already gone (a deleted event).
 */
export class ExitGhost extends Component<Props> {
  private live = createRef<HTMLDivElement>();
  private layer = createRef<HTMLDivElement>();
  private timers = new Set<number>();

  getSnapshotBeforeUpdate(prev: Props): Snapshot | null {
    if (prev.id === null || prev.id === this.props.id || reducedMotion()) return null;
    const src = this.live.current?.firstElementChild;
    if (!(src instanceof HTMLElement)) return null;
    const scroll: [number, number][] = [];
    src.querySelectorAll('*').forEach((el, i) => {
      if (el.scrollTop > 0) scroll.push([i, el.scrollTop]);
    });
    return { node: src.cloneNode(true) as HTMLElement, scroll, closing: this.props.id === null };
  }

  componentDidUpdate(_prev: Props, _state: unknown, snap: Snapshot | null) {
    const layer = this.layer.current;
    if (!snap || !layer) return;
    const { node, scroll, closing } = snap;
    // Scrolled elements are found by index, so look them up before anything is removed.
    const all = node.querySelectorAll('*');
    const scrolled = scroll.map(([i, top]) => [all[i], top] as const);
    // No duplicate ids while the copy is up (SVG ids stay: patterns are referenced by them).
    for (const el of [node, ...all]) if (el.id && !(el instanceof SVGElement)) el.removeAttribute('id');
    if (!closing) node.querySelectorAll('[data-exit="backdrop"]').forEach((el) => el.remove());
    layer.append(node);
    for (const [el, top] of scrolled) if (el) el.scrollTop = top;
    const timer = window.setTimeout(() => {
      node.remove();
      this.timers.delete(timer);
    }, EXIT_MS);
    this.timers.add(timer);
  }

  componentWillUnmount() {
    this.timers.forEach((t) => clearTimeout(t));
  }

  render() {
    return (
      <>
        <div ref={this.layer} className={`exit-layer ${this.props.layerClassName}`} aria-hidden inert />
        <div ref={this.live} className="contents">
          {this.props.children}
        </div>
      </>
    );
  }
}
