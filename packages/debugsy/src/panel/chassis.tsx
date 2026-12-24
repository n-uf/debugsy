/**
 * The panel: a tray along the edge it is docked to, and the full log that slides out from behind it. On `bottom` and
 * `top` the tray is a row and the log has a height; on `right` and `left` it is a rail and the log has a width.
 */
import { type CSSProperties, type ReactElement, type RefObject, useCallback,useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useClickOutside } from "../panel-ux";
import { agentIsIn } from "./agent-view";
import { Content } from "./content";
import { DepsStrip } from "./deps-controls";
import { useConcreteTheme, useModel, usePresence, useView } from "./hooks";
import { isVertical } from "./model";
import { ModulePopover, ModuleStrip, pointGroups, pointsOn } from "./module-nav";
import { importTrace } from "./replay";
import { isEditable } from "./shortcuts";
import { RAIL_PX } from "./styles/window";
import { AgentStrip, Tray } from "./tray";
import type { DebugsyPanelEdge } from "./types";
import { countLabel, LogContext, useLog } from "./use-log";
import { WindowEdge } from "./window";

/** As long as the stylesheet's `dbg-k-rise` and `dbg-k-sink` */
const LEAVE_MS = 180;

const EDGE_PX = 9;
/** A tray of one row, before it is measured */
const TRAY_PX = 61;

/** `strip`: closed, but an agent may look, and is never without its light */
type Place = "panel" | "strip" | "hidden";

/** The window's height, or its width without the page's scrollbar, which the panel stands beside */
const useWindowSize = (vertical: boolean): number =>
  useSyncExternalStore(
    (onChange) => {
      window.addEventListener("resize", onChange);
      return () => window.removeEventListener("resize", onChange);
    },
    () => (vertical ? document.documentElement.clientWidth || window.innerWidth : window.innerHeight),
  );

const observe = (element: Element, onSize: () => void): (() => void) => {
  onSize();
  if (typeof ResizeObserver !== "function") return () => {};
  const observer = new ResizeObserver(onSize);
  observer.observe(element);
  return () => observer.disconnect();
};

interface ChassisProps {
  /** The element the panel lives in, as the page knows it */
  readonly hostRef: RefObject<HTMLElement>;
  /** Tells the page how much room the panel takes on its edge; null when it takes none */
  publishRoom(px: number | null, edge: DebugsyPanelEdge): void;
}

export function Chassis({ hostRef, publishRoom }: ChassisProps): ReactElement | null {
  const model = useModel();
  const view = useView();
  const log = useLog();
  const { live, agent, mode, picking, closesOutside, advanced, edge, replay } = view;
  const vertical = isVertical(edge);
  const theme = useConcreteTheme(view.theme);
  const isFull = mode === "full";

  const place: Place = mode !== "none" ? "panel" : agentIsIn(agent) ? "strip" : "hidden";
  const [shown, leaving] = usePresence<Place>(place, "hidden", LEAVE_MS);
  const [extended, notFull] = usePresence<boolean>(isFull, false, LEAVE_MS);
  const [strip, stripLeaving] = usePresence<boolean>(advanced, false, LEAVE_MS);
  // The whole window leaves with its log as it is
  const folding = notFull && !leaving;

  const body = useRef<HTMLDivElement>(null);
  const control = useRef<HTMLDivElement>(null);
  const find = useRef<HTMLInputElement>(null);

  const [resizing, setResizing] = useState(false);
  const [chrome, setChrome] = useState(EDGE_PX + TRAY_PX);
  const maxSize = Math.max(0, useWindowSize(vertical) - chrome);
  const size = Math.min(vertical ? view.width : view.height, maxSize);

  /** What the tray takes on the axis the log is sized along */
  const trayRoom = useCallback(
    (tray: HTMLElement): number => (vertical ? tray.offsetWidth || RAIL_PX : tray.offsetHeight || TRAY_PX),
    [vertical],
  );

  // In the tray too: what opens beside a rail is as wide as this leaves room for
  useLayoutEffect(() => {
    const tray = control.current;
    if (!tray) return;
    return observe(tray, () => setChrome(EDGE_PX + trayRoom(tray)));
  }, [shown, trayRoom]);

  // Its room is given back as it starts to leave, so the page moves along with it. The strip takes none.
  const takesRoom = shown === "panel" && !leaving;
  const isExtended = extended && !folding;
  // The log stands beyond the tray, out of the panel's own box, so the two are measured apart
  useLayoutEffect(() => {
    const tray = control.current;
    if (!tray || !takesRoom) return;
    const tell = (): void => {
      const log = isExtended ? body.current : null;
      publishRoom(trayRoom(tray) + (log ? (vertical ? log.offsetWidth : log.offsetHeight) || EDGE_PX : 0), edge);
    };
    const stops = [observe(tray, tell), ...(body.current ? [observe(body.current, tell)] : [])];
    return () => {
      for (const stop of stops) stop();
      publishRoom(null, edge);
    };
  }, [takesRoom, isExtended, publishRoom, edge, vertical, trayRoom]);

  const close = useCallback(() => model.setMode("none"), [model]);
  useClickOutside(hostRef, close, closesOutside && isFull && !picking);

  /** Set by `/`: the field may have to come on screen first */
  const wantsFind = useRef(false);
  useEffect(() => {
    if (!wantsFind.current || !isFull) return;
    wantsFind.current = false;
    find.current?.focus();
  });

  const groups = useMemo(() => pointGroups(live), [live]);
  const points = pointsOn(groups);
  const status = [
    "debugsy",
    `${points} points`,
    `${countLabel(log.events.length, log.shown.events.length)} logs`,
    replay ? "replay" : log.isPaused ? `paused, +${log.queued} queued` : !log.scroll.isFollowing && `snapshot, +${log.queued} queued`,
    log.evicted > 0 && `${log.evicted} older evicted`,
    live.stopped && "logging is stopped",
  ].filter(Boolean);

  if (shown === "hidden") return null;
  return (
    <LogContext value={log}>
      <div
        // The strip is another element: the page counts no layout shift, and each has its own way in and out
        key={shown}
        className="dbg-chassis"
        data-dock={shown === "strip" ? "hidden" : isFull ? edge : "tray"}
        data-edge={edge}
        // The rail's layout; the strip has none
        data-vertical={(shown === "panel" && vertical) || undefined}
        data-theme={theme}
        // The room beside a rail, for the stylesheet: no unit of its own leaves out the page's scrollbar
        style={vertical ? ({ "--dbg-room": `${maxSize}px` } as CSSProperties) : undefined}
        data-resizing={resizing || undefined}
        data-leaving={leaving || undefined}
        inert={leaving}
        role="region"
        aria-label="debugsy"
        tabIndex={-1}
        onKeyDown={(event) => {
          if (shown !== "panel" || event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey || isEditable(event.target)) return;
          event.preventDefault();
          wantsFind.current = true;
          model.set({ tab: "stream" });
          model.setMode("full");
        }}
        // A trace file dropped on the panel is read here. It goes no further, so the app's own drop takes none of it.
        onDragOver={(event) => {
          if (shown !== "panel" || !event.dataTransfer.types.includes("Files")) return;
          event.preventDefault();
          event.stopPropagation();
        }}
        onDrop={(event) => {
          const file = shown === "panel" ? event.dataTransfer.files[0] : undefined;
          if (!file) return;
          event.preventDefault();
          event.stopPropagation();
          void importTrace(model, file);
        }}
      >
        {shown === "strip" ? (
          <div className="dbg-control">
            <AgentStrip agent={agent} />
          </div>
        ) : (
          <>
            {extended ? (
              <div ref={body} className="dbg-extended" data-folding={folding || undefined} inert={folding}>
                <WindowEdge
                  edge={edge}
                  size={size}
                  maxSize={maxSize}
                  resizing={resizing}
                  onResize={(next) => {
                    model.touchControl("height");
                    model.set(vertical ? { width: next } : { height: next });
                  }}
                  onResizing={setResizing}
                />
                <div className="dbg-body" style={vertical ? { width: size } : { height: size }}>
                  <Content points={points} size={size} maxSize={maxSize} findRef={find} />
                </div>
              </div>
            ) : null}
            <div ref={control} className="dbg-control">
              {strip ? <DepsStrip events={live.events} leaving={stripLeaving} /> : null}
              <ModuleStrip groups={groups} />
              <Tray groups={groups} status={isFull ? status.join(" · ") : null} />
              <ModulePopover groups={groups} />
            </div>
          </>
        )}
      </div>
    </LogContext>
  );
}
