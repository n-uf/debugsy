import { type ReactElement, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { revealsValues } from "../core/env";
import { api } from "../core/global";
import { agentIsIn } from "./agent-view";
import { Icon, Key, Segmented } from "./controls";
import { downloadTrace, eventsText } from "./copy";
import { AgentLight, Drawer, KillKey } from "./drawer";
import { ErrorsView, RendersView } from "./group-views";
import { isProblem } from "./groups";
import { useConcreteTheme, useModel, usePresence, useView } from "./hooks";
import { eventsLabel, placeOf, queuedCount, shownLog } from "./model";
import { filterEvents } from "./query";
import { isEditable } from "./shortcuts";
import { StreamView } from "./stream-view";
import { Switchboard } from "./switchboard";
import type { DebugsyDock, DebugsyTheme } from "./types";

/** As long as the stylesheet's animations */
const LEAVE_MS = 160;

const THEME_NAMES: readonly DebugsyTheme[] = ["dark", "light", "system", "surface", "paper", "contrast"];
const DOCKS: readonly DebugsyDock[] = ["bottom", "right", "pill"];

function Settings(): ReactElement {
  const model = useModel();
  const { theme, dock, copyFormat, live } = useView();
  return (
    <div className="dbg-settings" role="group" aria-label="Settings" data-popover="">
      <span className="dbg-label">Theme</span>
      <Segmented label="Theme" value={theme} options={THEME_NAMES.map((name) => [name, name])} onChange={(next) => model.set({ theme: next })} />
      <span className="dbg-label">Dock</span>
      <Segmented label="Dock" value={dock} options={DOCKS.map((name) => [name, name])} onChange={model.setDock} />
      <span className="dbg-label">Copy as</span>
      <Segmented
        label="Copy as"
        value={copyFormat}
        options={[
          ["ndjson", "ndjson"],
          ["json", "json"],
        ]}
        onChange={(next) => model.set({ copyFormat: next })}
      />
      <span className="dbg-label">Console</span>
      <Segmented
        label="Repeat the log in the console"
        value={live.console ? "on" : "off"}
        options={[
          ["off", "off"],
          ["on", "on"],
        ]}
        onChange={(next) => {
          api.setConsole(next === "on");
          model.refresh();
        }}
      />
    </div>
  );
}

function Pill({ hasErrors }: { readonly hasErrors: boolean }): ReactElement {
  const model = useModel();
  const { agent } = useView();
  return (
    <>
      <Key label="Open the debugsy panel" className="dbg-brand" onClick={model.unfold}>
        <span className="dbg-led" data-state={hasErrors ? "error" : "on"} aria-hidden="true" />
        debugsy
      </Key>
      <AgentLight agent={agent} />
      {agentIsIn(agent) ? <KillKey agent={agent} /> : null}
    </>
  );
}

function Panel(): ReactElement {
  const model = useModel();
  const view = useView();
  const { tab, query, regex, frozen, agent, settings, drawer, picking, picked, copyFormat, note, live } = view;
  const log = shownLog(view);
  const { events, error } = useMemo(() => filterEvents(log.events, query, regex), [log, query, regex]);
  const hasErrors = useMemo(() => log.events.some(isProblem), [log]);
  const [drawn, drawerLeaving] = usePresence(drawer, null, LEAVE_MS);
  const [asked, settingsLeaving] = usePresence(settings, false, LEAVE_MS);

  const status = [
    events.length === log.events.length ? eventsLabel(events) : `${events.length} of ${eventsLabel(log.events)}`,
    frozen && `paused, +${queuedCount(view)} queued`,
    log.evictedCount > 0 && `${log.evictedCount} older ones dropped`,
    live.stopped && "logging is stopped",
  ].filter(Boolean);
  return (
    <>
      <header className="dbg-rail">
        <span className="dbg-label dbg-brand">debugsy</span>
        <Segmented
          label="View"
          value={tab}
          options={[
            ["stream", "Stream"],
            ["renders", "Renders"],
            [
              "errors",
              <>
                Errors
                <span className="dbg-led" data-state={hasErrors ? "error" : "off"} aria-hidden="true" />
              </>,
            ],
          ]}
          onChange={(next) => model.set({ tab: next })}
        />
        <div className="dbg-tools" role="group" aria-label="Log">
          <Key pressed={frozen !== null} className="dbg-pause" title="Hold the view still; logging goes on" onClick={model.togglePause}>
            {frozen ? "Resume" : "Pause"}
          </Key>
          <Key title="Put a line into the log here" onClick={model.mark}>
            Mark
          </Key>
          <Key title="Empty the log" onClick={model.clear}>
            Clear
          </Key>
          <Key title="Copy the lines the filter leaves" onClick={() => void model.copy(eventsText(events, copyFormat), eventsLabel(events))}>
            Copy
          </Key>
          <Key title="Save the whole log as a .debugsy.json file" onClick={() => model.note(`Saved ${downloadTrace(api.exportTrace())}`)}>
            Export
          </Key>
          {revealsValues() ? (
            <Key label="Pick an element on the page" className="dbg-square" pressed={picking} onClick={() => model.set({ picking: !picking })}>
              <Icon name="pick" />
            </Key>
          ) : null}
        </div>
        <div className="dbg-tools dbg-tools-end" role="group" aria-label="Agent and panel">
          <AgentLight agent={agent} />
          <KillKey agent={agent} />
          <Key expanded={drawer === "agent"} label="Agent details" onClick={() => model.set({ drawer: drawer === "agent" ? null : "agent" })}>
            Details
          </Key>
          <span data-popover="">
            <Key label="Settings" className="dbg-square" expanded={settings} onClick={() => model.set({ settings: !settings })}>
              <Icon name="settings" />
            </Key>
          </span>
          <Key label="Fold to the status light" className="dbg-square" onClick={model.fold}>
            <Icon name="fold" />
          </Key>
          <Key label="Close the panel" className="dbg-square" onClick={() => model.set({ open: false, settings: false, picking: false })}>
            <Icon name="close" />
          </Key>
        </div>
      </header>
      <div className="dbg-body">
        <Switchboard modules={live.modules} />
        <main className="dbg-main">
          {tab === "stream" ? <StreamView events={events} error={error} /> : null}
          {tab === "renders" ? <RendersView events={log.events} /> : null}
          {tab === "errors" ? <ErrorsView events={log.events} /> : null}
        </main>
        {drawn ? <Drawer content={drawn} leaving={drawerLeaving} agent={agent} picked={picked} /> : null}
        {asked ? (
          <div className="dbg-settings-place" data-leaving={settingsLeaving || undefined} inert={settingsLeaving}>
            <Settings />
          </div>
        ) : null}
      </div>
      <footer className="dbg-status">
        <span>{status.join(" · ")}</span>
        <span role="status" data-error={error !== null || undefined}>
          {picking ? "Click an element on the page. Esc cancels." : (error ?? note)}
        </span>
      </footer>
    </>
  );
}

interface ChassisProps {
  /** Tells the page how high a bottom panel is */
  publishHeight(px: number | null): void;
}

const NOMINAL_HEIGHT = 340;

export function Chassis({ publishHeight }: ChassisProps): ReactElement | null {
  const model = useModel();
  const view = useView();
  const theme = useConcreteTheme(view.theme);
  const place = placeOf(view);
  const [shown, leaving] = usePresence(place, "hidden", LEAVE_MS);
  const root = useRef<HTMLDivElement>(null);
  const hasErrors = useMemo(() => shown === "pill" && view.live.events.some(isProblem), [shown, view.live]);

  // Its room is given back as it starts to leave, so the page moves along with it
  const takesRoom = shown === "bottom" && !leaving;
  useLayoutEffect(() => {
    const element = root.current;
    if (!takesRoom || !element) return;
    const publish = (): void => publishHeight(element.getBoundingClientRect().height || NOMINAL_HEIGHT);
    publish();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(publish) : null;
    observer?.observe(element);
    return () => {
      observer?.disconnect();
      publishHeight(null);
    };
  }, [takesRoom, publishHeight]);

  // A press anywhere else closes the settings
  useEffect(() => {
    const element = root.current;
    if (!view.settings || !element) return;
    const onPress = (event: Event): void => {
      if (!(event.target as Element).closest("[data-popover]")) model.set({ settings: false });
    };
    element.addEventListener("pointerdown", onPress);
    return () => element.removeEventListener("pointerdown", onPress);
  }, [view.settings, shown, model]);

  if (shown === "hidden") return null;
  return (
    <div
      ref={root}
      // Another dock is another element: the page counts no layout shift, and each has its own way in and out
      key={shown}
      className="dbg-chassis"
      data-dock={shown}
      data-theme={theme}
      data-leaving={leaving || undefined}
      inert={leaving}
      role="region"
      aria-label="debugsy"
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey || isEditable(event.target)) return;
        event.preventDefault();
        const focusQuery = (): void => root.current?.querySelector<HTMLElement>("[data-dbg-query]")?.focus();
        if (view.tab === "stream") focusQuery();
        else {
          model.set({ tab: "stream" });
          requestAnimationFrame(focusQuery);
        }
      }}
    >
      {shown === "pill" ? <Pill hasErrors={hasErrors} /> : <Panel />}
    </div>
  );
}
