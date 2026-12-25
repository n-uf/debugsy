/**
 * A panel docked to an edge of the window: a tray along it, and the full view that slides out from behind the tray. At
 * the bottom and top the tray is a row and the view has a height; at the right and left it is a rail and the view has a
 * width. In kavun's words and lamps: a control is a word, and its size never depends on its state.
 */
import {
  type ComponentPropsWithRef,
  type CSSProperties,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { ShadowHost, Side } from "../ui-dom";
import { isUpright } from "../ui-dom/bare-host";
import { useClickOutside, useEscape, usePresence } from "./hooks";

/** As long as the stylesheet's slides */
const LEAVE_MS = 180;
const EDGE_PX = 9;
/** A tray of one row and a rail, before they are measured */
const TRAY_PX = 60;
const RAIL_PX = 112;

/** led: cyan. ok, warn, err: levels. caution: pink, for what destroys and for alerts */
export type Tone = "led" | "ok" | "warn" | "err" | "caution";

/** Unlit without a tone */
export const Lamp = ({ tone }: { readonly tone?: Tone }): ReactElement => <span className="dbg-lamp" data-tone={tone} aria-hidden="true" />;

export interface WordProps extends ComponentPropsWithRef<"button"> {
  /** The current choice: brighter, under an LED */
  readonly active?: boolean;
  readonly tone?: Tone;
  /** Its label changes: the length of the longest one, which it is always as wide as */
  readonly swaps?: number;
}

/** A button: an engraved word */
export function Word({ active, tone, swaps, className, children, ...rest }: WordProps): ReactElement {
  return (
    <button
      type="button"
      {...rest}
      className={className ? `dbg-word ${className}` : "dbg-word"}
      data-active={active || undefined}
      data-tone={tone}
    >
      {swaps ? <span style={{ minWidth: `${(swaps * 1.1).toFixed(1)}ch`, textAlign: "left" }}>{children}</span> : children}
    </button>
  );
}

/** `tray`: the tray alone. `full`: with the view beyond it */
export type ShellMode = "none" | "tray" | "full";

export interface DevtoolsShellProps {
  readonly host: ShadowHost;
  /** Its name, to a screen reader */
  readonly label: string;
  readonly mode: ShellMode;
  /** Default `bottom` */
  readonly edge?: Side;
  /** The view's height, or its width at the right or left. It is never shown larger than the window has room for. */
  readonly size: number;
  readonly tray: ReactNode;
  /** The view */
  readonly children?: ReactNode;
  /** Whether a press on the page closes the full panel. Default false */
  readonly closesOutside?: boolean;
  /** More for its element: classes, `data-*`, and handlers for keys and drops anywhere in it */
  readonly rootProps?: ComponentPropsWithRef<"div"> & { readonly [data: `data-${string}`]: string | undefined };
  /** Escape closes the panel once nothing else is open in it */
  onModeChange(mode: ShellMode): void;
  onSizeChange(size: number): void;
}

const onWindowResize = (onChange: () => void): (() => void) => {
  window.addEventListener("resize", onChange);
  return () => window.removeEventListener("resize", onChange);
};

/** The window's height, or its width without the page's scrollbar, which the panel stands beside. 0 on a server. */
const useWindowSize = (across: boolean): number =>
  useSyncExternalStore(
    onWindowResize,
    () => (across ? document.documentElement.clientWidth || window.innerWidth : window.innerHeight),
    () => 0,
  );

const observe = (element: Element, onSize: () => void): (() => void) => {
  onSize();
  if (typeof ResizeObserver !== "function") return () => {};
  const observer = new ResizeObserver(onSize);
  observer.observe(element);
  return () => observer.disconnect();
};

export function DevtoolsShell(props: DevtoolsShellProps): ReactElement | null {
  const { host, label, mode, edge = "bottom", tray, children, closesOutside = false, rootProps, onModeChange, onSizeChange } = props;
  const across = isUpright(edge);
  const isOpen = mode !== "none";
  const isFull = mode === "full";
  const [shown, leaving] = usePresence(isOpen, false, LEAVE_MS);
  const [extended, notFull] = usePresence(isFull, false, LEAVE_MS);
  // The whole panel leaves with its view as it is
  const folding = notFull && !leaving;

  const view = useRef<HTMLDivElement>(null);
  const control = useRef<HTMLDivElement>(null);
  const [resizing, setResizing] = useState(false);
  const [chrome, setChrome] = useState(EDGE_PX + TRAY_PX);
  const maxSize = Math.max(0, useWindowSize(across) - chrome);
  const size = Math.max(0, Math.min(props.size, maxSize));

  const close = (): void => onModeChange("none");
  const element = useRef(host.element);
  useEscape(host, close, isOpen, true);
  useClickOutside(element, close, closesOutside && isFull);

  // Above a dialog the page has opened meanwhile
  useLayoutEffect(() => {
    element.current = host.element;
    if (mode !== "none") host.raise();
  }, [host, mode]);

  /** What the tray takes on the axis the view is sized along */
  const trayRoom = useCallback((of: HTMLElement): number => (across ? of.offsetWidth || RAIL_PX : of.offsetHeight || TRAY_PX), [across]);
  useLayoutEffect(() => {
    const of = control.current;
    if (!shown || !of) return;
    return observe(of, () => setChrome(EDGE_PX + trayRoom(of)));
  }, [shown, trayRoom]);

  // The room is given back as it starts to leave, so the page moves along with it. The view stands beyond the tray, out
  // of the panel's own box, so the two are measured apart.
  const takesRoom = shown && !leaving;
  const isExtended = extended && !folding;
  useLayoutEffect(() => {
    const of = control.current;
    if (!of || !takesRoom) return;
    const beyond = isExtended ? view.current : null;
    const tell = (): void => host.publishRoom(trayRoom(of) + (beyond ? (across ? beyond.offsetWidth : beyond.offsetHeight) : 0), edge);
    const stops = [observe(of, tell), ...(beyond ? [observe(beyond, tell)] : [])];
    return () => {
      for (const stop of stops) stop();
      host.publishRoom(null, edge);
    };
  }, [takesRoom, isExtended, host, edge, across, trayRoom]);

  if (!shown) return null;
  return (
    <div
      {...rootProps}
      className={rootProps?.className ? `dbg-shell ${rootProps.className}` : "dbg-shell"}
      data-mode={mode}
      data-edge={edge}
      data-axis={across ? "x" : "y"}
      data-resizing={resizing || undefined}
      data-leaving={leaving || undefined}
      inert={leaving}
      role="region"
      aria-label={label}
      tabIndex={-1}
      style={{ "--size": `${size}px` } as CSSProperties}
    >
      {extended ? (
        <div ref={view} className="dbg-extended" data-leaving={folding || undefined} inert={folding}>
          <ResizeEdge edge={edge} size={size} maxSize={maxSize} resizing={resizing} onResize={onSizeChange} onResizing={setResizing} />
          <div className="dbg-body">{children}</div>
        </div>
      ) : null}
      <div ref={control} className="dbg-control">
        {tray}
      </div>
    </div>
  );
}

/** The way into the page from each edge: where a drag or an arrow key makes the panel larger */
const INWARD: Readonly<Record<Side, { readonly x: number; readonly y: number; readonly more: string; readonly less: string }>> = {
  bottom: { x: 0, y: -1, more: "ArrowUp", less: "ArrowDown" },
  top: { x: 0, y: 1, more: "ArrowDown", less: "ArrowUp" },
  right: { x: -1, y: 0, more: "ArrowLeft", less: "ArrowRight" },
  left: { x: 1, y: 0, more: "ArrowRight", less: "ArrowLeft" },
};

interface ResizeEdgeProps {
  readonly edge: Side;
  readonly size: number;
  readonly maxSize: number;
  readonly resizing: boolean;
  onResize(size: number): void;
  onResizing(on: boolean): void;
}

/** The panel's inner edge: drag it, or focus it and use the arrow keys (±20px, ±100px with Shift) */
function ResizeEdge({ edge, size, maxSize, resizing, onResize, onResizing }: ResizeEdgeProps): ReactElement {
  const start = useRef<{ readonly x: number; readonly y: number; readonly size: number } | null>(null);
  const inward = INWARD[edge];
  const resize = (next: number): void => onResize(Math.round(Math.max(0, Math.min(maxSize, next))));
  const stop = (): void => {
    if (!start.current) return;
    start.current = null;
    onResizing(false);
  };
  return (
    <div
      className="dbg-edge"
      role="separator"
      aria-orientation={isUpright(edge) ? "vertical" : "horizontal"}
      aria-label="Resize panel"
      aria-valuenow={size}
      aria-valuemin={0}
      aria-valuemax={maxSize}
      title="Drag to resize"
      tabIndex={0}
      data-active={resizing || undefined}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        // Every move until the release comes here, wherever the pointer goes: the page hears of none
        event.currentTarget.setPointerCapture(event.pointerId);
        start.current = { x: event.clientX, y: event.clientY, size };
        onResizing(true);
      }}
      onPointerMove={(event) => {
        const from = start.current;
        if (from) resize(from.size + (event.clientX - from.x) * inward.x + (event.clientY - from.y) * inward.y);
      }}
      onPointerUp={stop}
      onPointerCancel={stop}
      onLostPointerCapture={stop}
      onKeyDown={(event) => {
        const step = event.shiftKey ? 100 : 20;
        const delta = event.key === inward.more ? step : event.key === inward.less ? -step : 0;
        if (delta === 0) return;
        event.preventDefault();
        resize(size + delta);
      }}
    />
  );
}

export interface TrayBarProps {
  /** Words ahead of the display: what can be turned on and off */
  readonly lead?: ReactNode;
  /** In the recessed display */
  readonly children?: ReactNode;
  /** The panel's own words, in two rows after the display. In the rail they are at its foot. */
  readonly actions?: ReactNode;
}

/** What goes in the tray: a row at the bottom and top, a column in the rail */
export const TrayBar = ({ lead, children, actions }: TrayBarProps): ReactElement => (
  <div className="dbg-tray">
    {lead ? <div className="dbg-lead">{lead}</div> : null}
    <div className="dbg-readout">{children}</div>
    {actions ? (
      <div className="dbg-actions" role="group" aria-label="Panel">
        {actions}
      </div>
    ) : null}
  </div>
);

export interface TabItem {
  readonly id: string;
  readonly label: string;
  /** Null keeps its place free, so that a count that comes and goes moves no tab. Over 99 it is `99+`. */
  readonly badge?: number | string | null;
}

export interface TabStripProps {
  readonly tabs: readonly TabItem[];
  readonly active: string;
  readonly label: string;
  /** The `id` of the element that shows the active tab */
  readonly panelId?: string;
  onSelect(id: string): void;
}

/** Arrows, Home and End move between the tabs, and Tab leaves them */
export function TabStrip({ tabs, active, label, panelId, onSelect }: TabStripProps): ReactElement {
  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    const at = tabs.findIndex(({ id }) => id === active);
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: tabs.length - 1 }[event.key];
    if (to === undefined || tabs.length === 0 || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    const index = (to + tabs.length) % tabs.length;
    onSelect(tabs[index]!.id);
    event.currentTarget.querySelectorAll<HTMLElement>("[role=tab]")[index]?.focus();
  };
  const hasActive = tabs.some(({ id }) => id === active);
  return (
    <div className="dbg-tabs" role="tablist" aria-label={label} onKeyDown={onKeyDown}>
      {tabs.map(({ id, label: name, badge }, i) => (
        <Word
          key={id}
          role="tab"
          active={id === active}
          aria-selected={id === active}
          aria-controls={id === active ? panelId : undefined}
          tabIndex={id === active || (!hasActive && i === 0) ? 0 : -1}
          onClick={() => onSelect(id)}
        >
          {name}
          {badge === undefined ? null : (
            <span style={{ minWidth: "3ch", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
              {typeof badge === "number" && badge > 99 ? "99+" : badge}
            </span>
          )}
        </Word>
      ))}
    </div>
  );
}
