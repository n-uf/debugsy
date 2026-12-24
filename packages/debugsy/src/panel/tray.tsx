/**
 * The control tray: the points, the dependency words, and the readout with the panel's own words at its end. A row on
 * `bottom` and `top`; on `right` and `left` the stylesheet stands it up as a rail.
 */
import { type ReactElement, useEffect, useRef } from "react";
import { type ReadoutTone, useReadout } from "../panel-ux";
import { type AgentStatus, agentIsIn } from "./agent-view";
import { Lamp, type LampState, Meter, Word } from "./controls";
import { DepsControls } from "./deps-controls";
import { AGENT_STATES, AgentLight, KillKey } from "./drawer";
import { clockOf } from "./format";
import { useModel, useView } from "./hooks";
import { ModuleNav, paneStyle, type PointGroup } from "./module-nav";
import { useLogControls } from "./use-log";

const LAMPS: Readonly<Record<ReadoutTone, LampState>> = { info: "on", ok: "on", warn: "warn", caution: "alert" };

interface LineProps {
  readonly text: string;
  readonly lamp?: LampState;
  readonly tone?: ReadoutTone;
  readonly progress?: number;
  /** Said by the live region already */
  readonly isSaid?: boolean;
}

const Line = ({ text, lamp, tone, progress, isSaid }: LineProps): ReactElement => (
  <div className="dbg-readout-single" data-tone={tone}>
    <div className="dbg-readout-line">
      {lamp ? <Lamp state={lamp} /> : null}
      <span className="dbg-readout-msg" aria-hidden={isSaid || undefined}>
        {text}
      </span>
    </div>
    {progress === undefined ? null : <Meter value={progress} label={text} tone={tone === "warn" || tone === "caution" ? tone : undefined} />}
  </div>
);

/** What the word under the pointer does, else what just happened, else a filter that failed, else the log itself */
function Screen({ status }: { readonly status: string | null }): ReactElement {
  const model = useModel();
  const { picking, live } = useView();
  const { liveEvents, error } = useLogControls();
  const { readout, hover, notify } = useReadout(liveEvents);
  useEffect(() => model.connectReadout({ hover, notify }), [model, hover, notify]);

  const notice = readout.kind === "notice" ? readout : null;
  const pickHint = "Click an element on the page. Esc cancels.";
  let line: ReactElement | null = null;
  if (picking) line = <Line key="pick" text={pickHint} lamp="busy" isSaid />;
  else if (readout.kind === "hover") line = <Line key={readout.text} text={readout.text} lamp="off" />;
  else if (notice) {
    // Keyed by its tone alone, so that the meter of a copy grows on and doesn't start over
    line = <Line key={`notice-${notice.tone}`} text={notice.text} lamp={LAMPS[notice.tone]} tone={notice.tone} progress={notice.progress} isSaid />;
  } else if (error) line = <Line key="error" text={error} lamp="alert" tone="caution" />;
  else if (status) line = <Line key="status" text={status} />;

  return (
    <div className="dbg-readout-screen">
      <span className="dbg-hidden" role="status">
        {picking ? pickHint : notice?.text}
      </span>
      {line ??
        (liveEvents.length === 0 ? (
          <span className="dbg-readout-empty">
            {live.events.length > 0 ? "No logs match the filters" : "Enable debug points and interact with the page"}
          </span>
        ) : (
          <div className="dbg-readout-rows">
            {(readout.kind === "live" ? readout.events : []).map((event) => (
              <div key={event.seq} className="dbg-readout-row" data-level={event.level}>
                <span className="dbg-readout-time">{clockOf(event.ts).slice(0, 8)}</span>
                <span className="dbg-readout-point">{event.point}</span>
                <span className="dbg-readout-msg">{event.message}</span>
              </div>
            ))}
          </div>
        ))}
    </div>
  );
}

/** Each group is columns of its own, so that the words to the right stay where they are when one comes or goes */
function Actions(): ReactElement {
  const model = useModel();
  const { mode, agent, extraActions, live, drawer } = useView();
  const { liveEvents, isFiltered, confirming, clear, clearFilters } = useLogControls();
  const expand = useRef<HTMLButtonElement>(null);
  const isFull = mode === "full";
  const hidesAll = !isFull && isFiltered && live.events.length > 0 && liveEvents.length === 0;
  return (
    <div className="dbg-readout-actions" role="group" aria-label="Panel">
      {agent.state === "off" ? null : (
        <div className="dbg-readout-group">
          {/* The light stays a status of its own, under a key that covers it */}
          <span className="dbg-agent-slot">
            <AgentLight agent={agent} />
            <button
              type="button"
              className="dbg-agent-open"
              aria-label="Show agent details"
              aria-expanded={drawer === "agent" && isFull}
              title={AGENT_STATES[agent.state]}
              onClick={() => {
                model.touchControl("agentDrawer");
                model.toggleAgentDetails();
              }}
            />
          </span>
          {agentIsIn(agent) ? <KillKey agent={agent} /> : null}
        </div>
      )}
      {extraActions.length > 0 ? (
        <div className="dbg-readout-group" role="group" aria-label="More">
          {extraActions.map(({ id, label, title, active, tone, onClick }) => (
            <Word key={id} size="sm" block tone={tone} active={active} pressed={active} hint={title} onClick={() => onClick()}>
              {label}
            </Word>
          ))}
        </div>
      ) : null}
      {hidesAll ? (
        // In the rail it goes first, where its coming moves none of the other words
        <div className="dbg-readout-group dbg-readout-unfilter">
          <Word
            size="sm"
            tone="caution"
            hint="Clear the text, the level and the chosen tags"
            onClick={() => {
              clearFilters();
              // This word goes away, and the focus with it
              expand.current?.focus();
            }}
          >
            Clear filters
          </Word>
        </div>
      ) : null}
      <div className="dbg-readout-group">
        <Word
          ref={expand}
          size="sm"
          block
          tone="led"
          swaps={7}
          hint={isFull ? "Fold to the tray" : "Open the full log"}
          topic="mode"
          onClick={() => model.setMode(isFull ? "tray" : "full")}
        >
          {isFull ? "Compact" : "Expand"}
        </Word>
        <Word
          size="sm"
          block
          tone={confirming ? "warn" : undefined}
          swaps={7}
          hint={confirming ? "Drop the snapshot and follow the log" : "Empty the log"}
          topic="clear"
          onClick={clear}
        >
          {confirming ? "Clear 2" : "Clear"}
        </Word>
        <Word size="sm" block tone="caution" hint="Close the panel" topic="mode" onClick={() => model.setMode("none")}>
          Close
        </Word>
      </div>
    </div>
  );
}

interface TrayProps {
  readonly groups: readonly PointGroup[];
  /** Shown instead of the newest lines, while the log itself is on screen */
  readonly status: string | null;
}

export function Tray({ groups, status }: TrayProps): ReactElement {
  const view = useView();
  // An open capsule takes its width from the readout, and never pushes it to a row of its own
  const hasCapsule = paneStyle(view) === "capsule" && groups.some(({ id }) => id === view.openModule);
  return (
    <div className="dbg-tray" data-dbg-tray="">
      <div className="dbg-tray-row" data-capsule={hasCapsule || undefined}>
        <div className="dbg-tray-section">
          <ModuleNav groups={groups} />
        </div>
        <div className="dbg-tray-section" data-separator="true">
          <DepsControls />
        </div>
        <div className="dbg-tray-section dbg-tray-display">
          <div className="dbg-readout">
            <Screen status={status} />
            <Actions />
          </div>
        </div>
      </div>
    </div>
  );
}

/** All that is left of a closed panel while an agent may look: its light and the way to lock it out */
export function AgentStrip({ agent }: { readonly agent: AgentStatus }): ReactElement {
  const model = useModel();
  return (
    <div className="dbg-strip">
      <AgentLight agent={agent} />
      <KillKey agent={agent} />
      <Word size="sm" tone="led" title="Open the debugsy panel" onClick={() => model.setMode("tray")}>
        Open
      </Word>
    </div>
  );
}
