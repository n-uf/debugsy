/** The panel: a tray along the bottom edge, and the full log that slides out from behind it. */
import { type ReactElement, type RefObject, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useClickOutside } from "../panel-ux";
import { agentIsIn } from "./agent-view";
import { Content, Rail, Sidebar } from "./content";
import { DepsStrip } from "./deps-controls";
import { useConcreteTheme, useModel, usePresence, useView } from "./hooks";
import { pointGroups, pointsOn } from "./module-nav";
import { isEditable } from "./shortcuts";
import { AgentStrip, Tray } from "./tray";
import { countLabel, LogContext, useLog } from "./use-log";
import { WindowEdge } from "./window";

/** As long as the stylesheet's `dbg-k-rise` and `dbg-k-sink` */
const LEAVE_MS = 180;

const EDGE_PX = 9;
/** A tray of one row, before it is measured */
const TRAY_PX = 61;

/** `strip`: closed, but an agent may look, and is never without its light */
type Place = "panel" | "strip" | "hidden";

const useWindowHeight = (): number =>
  useSyncExternalStore(
    (onChange) => {
      window.addEventListener("resize", onChange);
      return () => window.removeEventListener("resize", onChange);
    },
    () => window.innerHeight,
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
  /** Tells the page how high the panel is; null when it takes no room */
  publishHeight(px: number | null): void;
}

export function Chassis({ hostRef, publishHeight }: ChassisProps): ReactElement | null {
  const model = useModel();
  const view = useView();
  const log = useLog();
  const { live, agent, mode, picking, closesOutside, advanced } = view;
  const theme = useConcreteTheme(view.theme);
  const isFull = mode === "full";

  const place: Place = mode !== "none" ? "panel" : agentIsIn(agent) ? "strip" : "hidden";
  const [shown, leaving] = usePresence<Place>(place, "hidden", LEAVE_MS);
  const [extended, notFull] = usePresence<boolean>(isFull, false, LEAVE_MS);
  const [strip, stripLeaving] = usePresence<boolean>(advanced, false, LEAVE_MS);
  // The whole window leaves with its log as it is
  const folding = notFull && !leaving;

  const frame = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const control = useRef<HTMLDivElement>(null);
  const find = useRef<HTMLInputElement>(null);

  const [resizing, setResizing] = useState(false);
  const [chrome, setChrome] = useState(EDGE_PX + TRAY_PX);
  const maxHeight = Math.max(0, useWindowHeight() - chrome);
  const height = Math.min(view.height, maxHeight);

  useLayoutEffect(() => {
    const tray = control.current;
    if (!tray || !extended) return;
    return observe(tray, () => setChrome(EDGE_PX + (tray.offsetHeight || TRAY_PX)));
  }, [shown, extended]);

  // Its room is given back as it starts to leave, so the page moves along with it. The strip takes none.
  const takesRoom = shown === "panel" && !leaving;
  const isExtended = extended && !folding;
  useLayoutEffect(() => {
    const element = frame.current;
    if (!element || !takesRoom) return;
    const nominal = TRAY_PX + (isExtended ? EDGE_PX : 0);
    const stop = observe(element, () => {
      const measured = element.offsetHeight - (isExtended ? 0 : (body.current?.offsetHeight ?? 0));
      publishHeight(measured || nominal);
    });
    return () => {
      stop();
      publishHeight(null);
    };
  }, [takesRoom, isExtended, publishHeight]);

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
    log.isPaused ? `paused, +${log.queued} queued` : !log.scroll.isFollowing && `snapshot, +${log.queued} queued`,
    log.evicted > 0 && `${log.evicted} older evicted`,
    live.stopped && "logging is stopped",
  ].filter(Boolean);

  if (shown === "hidden") return null;
  return (
    <LogContext value={log}>
      <div
        ref={frame}
        // The strip is another element: the page counts no layout shift, and each has its own way in and out
        key={shown}
        className="dbg-chassis"
        data-dock={shown === "strip" ? "hidden" : isFull ? "bottom" : "tray"}
        data-theme={theme}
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
                  height={height}
                  maxHeight={maxHeight}
                  resizing={resizing}
                  onResize={(next) => model.set({ height: next })}
                  onResizing={setResizing}
                />
                <div className="dbg-body" style={{ height }}>
                  <Content onFind={() => find.current?.focus()} />
                  <Rail />
                  <Sidebar points={points} height={height} maxHeight={maxHeight} findRef={find} />
                </div>
              </div>
            ) : null}
            <div ref={control} className="dbg-control">
              {strip ? <DepsStrip events={live.events} leaving={stripLeaving} /> : null}
              <Tray groups={groups} status={isFull ? status.join(" · ") : null} />
            </div>
          </>
        )}
      </div>
    </LogContext>
  );
}
