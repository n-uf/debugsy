/** A box beside what opened it, in the host's portal root: above everything, and clear of a drawer's `transform`. */
import { type ReactElement, type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { type Align, computePlacement, type ShadowHost, type Side } from "../ui-dom";
import { useClickOutside, useEscape, useLatest, usePresence } from "./hooks";

/** As long as the stylesheet's `dbg-pop-out` */
export const POP_MS = 180;

/** It comes out of its anchor, and goes back there */
const AWAY: Readonly<Record<Side, string>> = { top: "0 6px", right: "-6px", bottom: "0 -6px", left: "6px" };

export interface PopoverProps {
  readonly host: ShadowHost;
  /** What it stands beside. A press on it doesn't count as one outside: it may be what closes it. */
  readonly anchorRef: RefObject<HTMLElement | null>;
  readonly open: boolean;
  /** Its name, to a screen reader */
  readonly label: string;
  /** The side of the anchor it stands on where it fits. Default `top` */
  readonly side?: Side;
  /** Default -1: its start in line with the anchor's */
  readonly align?: Align;
  /** Between the two. Default 4 */
  readonly gap?: number;
  /** Takes the focus as it opens, so that Escape is heard here. Default true */
  readonly autoFocus?: boolean;
  readonly children?: ReactNode;
  /** By Escape, or a press anywhere else */
  onClose(): void;
}

export function Popover(props: PopoverProps): ReactElement | null {
  const [shown, leaving] = usePresence(props.open, false, POP_MS);
  return shown ? createPortal(<Shelf {...props} leaving={leaving} />, props.host.portalRoot) : null;
}

function Shelf(props: PopoverProps & { readonly leaving: boolean }): ReactElement {
  const { host, anchorRef, label, side = "top", align = -1, gap = 4, autoFocus = true, leaving, children, onClose } = props;
  const box = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  useEscape(host, onClose, !leaving);
  useClickOutside([box, anchorRef], onClose, !leaving);

  const place = useLatest(() => {
    const element = box.current;
    const inner = content.current;
    const anchor = anchorRef.current;
    // On its way out it stays where it is. It is `inert` by then, and to measure it would cost it the focus that goes back
    // to the anchor below: Chromium takes that from what is inert at the next layout.
    if (leaving || !element || !inner || !anchor?.isConnected) return;
    const { style } = element;
    style.maxWidth = "";
    const { left: x, top: y, width, height } = anchor.getBoundingClientRect();
    const size = {
      width: element.offsetWidth,
      // Its full height while it is cut: to let go of `max-height` for a moment would lose the scroll position
      height: element.offsetHeight - inner.clientHeight + inner.scrollHeight,
    };
    const viewport = { x: 0, y: 0, width: document.documentElement.clientWidth || window.innerWidth, height: window.innerHeight };
    const placed = computePlacement({ anchor: { x, y, width, height }, size, viewport, side, align, gap });
    style.left = `${placed.rect.x}px`;
    style.top = `${placed.rect.y}px`;
    style.maxWidth = placed.rect.width < size.width ? `${placed.rect.width}px` : "";
    style.maxHeight = placed.rect.height < size.height ? `${placed.rect.height}px` : "";
    style.setProperty("--away", AWAY[placed.side]);
    element.dataset.side = placed.side;
  });
  // Before every paint, and where the anchor moves under it: the window resized, a list scrolled, a drawer slid in
  useLayoutEffect(() => place());
  useEffect(() => {
    const { shadowRoot } = host;
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(() => place()) : null;
    for (const element of [content.current, anchorRef.current]) if (element) observer?.observe(element);
    const follow = (): void => place();
    window.addEventListener("resize", follow);
    window.addEventListener("scroll", follow, true);
    // One inside the shadow root doesn't leave it
    for (const type of ["scroll", "transitionend", "animationend"]) shadowRoot.addEventListener(type, follow, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", follow);
      window.removeEventListener("scroll", follow, true);
      for (const type of ["scroll", "transitionend", "animationend"]) shadowRoot.removeEventListener(type, follow, true);
    };
  }, [host, anchorRef, place]);

  // The focus goes in, and where it is still in here at the end, back to the anchor
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    if (!leaving) {
      if (autoFocus) element.focus({ preventScroll: true });
    } else if (element.contains(host.shadowRoot.activeElement)) anchorRef.current?.focus({ preventScroll: true });
  }, [host, anchorRef, autoFocus, leaving]);

  return (
    <div ref={box} className="dbg-popover" role="dialog" aria-label={label} tabIndex={-1} data-leaving={leaving || undefined} inert={leaving}>
      <div ref={content} className="dbg-scroll">
        {children}
      </div>
    </div>
  );
}
