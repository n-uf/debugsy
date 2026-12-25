/**
 * All of the panel that is on the page from the start: the frame, which waits for what goes in it, says so where that
 * can't be had, and, while an agent may look, a light and a KILL that need nothing else to be there.
 */
import { createElement, type FC, type ReactElement, useEffect, useState } from "react";
import { usePresence } from "../ui-react/hooks";
import { DevtoolsShell, TrayBar, Word } from "../ui-react/shell";
import { type AgentStatus, agentIsIn, killAgent } from "./agent-view";
import { useModel, useView } from "./hooks";

/** The panel comes on screen whole: words that came in later would push the others aside. But not later than this. */
const PATIENCE_MS = 400;
/** What it comes with. In a live site there is only the first */
const WITH = process.env.NODE_ENV === "production" ? ["tray"] : ["tray", "react-tools"];

export function Shell(): ReactElement | null {
  const model = useModel();
  const { mode, loaded } = useView();
  const isOpen = mode !== "none";
  const [failed, setFailed] = useState(false);
  const [waited, setWaited] = useState(false);
  const isWhole = waited || WITH.every((id) => loaded[id]);

  useEffect(() => {
    if (!isOpen || isWhole || failed) return;
    const [first, ...rest] = WITH.map(model.load);
    first!.catch(() => setFailed(true));
    // One of the others that fails says so in its place in the tray
    for (const other of rest) other.catch(() => setWaited(true));
    const timer = setTimeout(() => setWaited(true), PATIENCE_MS);
    return () => clearTimeout(timer);
  }, [model, isOpen, isWhole, failed]);

  // The one view that asks for no context: it is what makes it
  const frame = (isWhole && loaded.tray?.views?.frame) as FC | undefined | false;
  return (
    <>
      {frame ? createElement(frame) : failed && isOpen ? <Failed onRetry={() => setFailed(false)} /> : null}
      {process.env.NODE_ENV === "production" ? null : <Strip />}
    </>
  );
}

function Failed({ onRetry }: { onRetry(): void }): ReactElement {
  const { host, setMode } = useModel();
  return (
    <DevtoolsShell
      host={host}
      label="debugsy"
      mode="tray"
      size={0}
      rootProps={{ className: "dbg-chassis" }}
      onModeChange={setMode}
      onSizeChange={() => {}}
      tray={
        <TrayBar
          actions={
            <>
              <Word tone="led" onClick={onRetry}>
                Retry
              </Word>
              <Word tone="caution" onClick={() => setMode("none")}>
                Close
              </Word>
            </>
          }
        >
          The panel couldn’t be loaded
        </TrayBar>
      }
    />
  );
}

// =============================================================================
// The agent's light. Development only, as the agent is
// =============================================================================

export const AGENT_STATES: Readonly<Record<AgentStatus["state"], string>> = {
  off: "Off. No agent can see this page.",
  read: "An agent may read the log and inspect components.",
  write: "An agent may read, and change what some libraries keep.",
  control: "An agent may read, and turn points and watches on and off.",
  killed: "Killed. Agents are locked out of this tab until you reconnect.",
};

/** Cyan while an agent may read, amber while it may change something. Always on screen when either holds. */
export function AgentLight({ agent }: { readonly agent: AgentStatus }): ReactElement {
  const { state, overriding, awaitsCode } = agent;
  const says = [`Agent: ${state}`, overriding && "overrides active", awaitsCode && "waits for its pairing code"].filter(Boolean).join(", ");
  return (
    <span className="dbg-word dbg-agent" data-agent={state} role="status" aria-label={says} title={AGENT_STATES[state]}>
      <span className="dbg-lamp" data-tone={state === "read" ? "led" : agentIsIn(agent) ? "warn" : undefined} aria-hidden="true" />
      Agent
    </span>
  );
}

export function KillWord(): ReactElement {
  const model = useModel();
  return (
    <Word
      tone="caution"
      title="Lock agents out of this tab at once"
      onClick={() => {
        killAgent();
        model.set({ lastControl: "agentDrawer" });
        model.refresh();
        model.note("Agents are locked out of this tab", { tone: "caution" });
      }}
    >
      Kill
    </Word>
  );
}

/** The panel is closed, but an agent may look, and is never without its light */
function Strip(): ReactElement | null {
  const model = useModel();
  const { mode, agent } = useView();
  const [shown, leaving] = usePresence(mode === "none" && agentIsIn(agent), false, 180);
  return shown ? (
    <div className="dbg-chassis dbg-pill dbg-strip" data-dock="hidden" data-leaving={leaving || undefined} inert={leaving} role="region" aria-label="debugsy">
      <AgentLight agent={agent} />
      <KillWord />
      <Word tone="led" title="Open the debugsy panel" onClick={() => model.setMode("tray")}>
        Open
      </Word>
    </div>
  ) : null;
}
