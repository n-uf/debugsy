import { type ReactElement, type ReactNode, useEffect, useState } from "react";
import { type AgentStatus, agentIsIn, killAgent, pairAgent, reconnectAgent } from "./agent-view";
import { CloseIcon, Key } from "./controls";
import { inspectionPacket } from "./copy";
import { useModel } from "./hooks";
import type { PickedElement } from "./picker";
import { Block } from "./stream-view";
import { DebugValueTree } from "./value-tree";

export const AGENT_STATES: Readonly<Record<AgentStatus["state"], string>> = {
  off: "Off. No agent can see this page.",
  read: "An agent may read the log and inspect components.",
  control: "An agent may read, and turn points and watches on and off.",
  killed: "Killed. Agents are locked out of this tab until you reconnect.",
};

/** Cyan while an agent may read, amber while it may change what is logged. Always on screen when either holds. */
export function AgentLight({ agent }: { readonly agent: AgentStatus }): ReactElement {
  return (
    <span className="dbg-agent" data-agent={agent.state} role="status" title={AGENT_STATES[agent.state]}>
      <span className="dbg-led" aria-hidden="true" />
      <span aria-hidden="true">Agent</span>
      <span className="dbg-hidden">
        Agent: {agent.state}
        {agent.overriding ? ", overrides active" : ""}
      </span>
    </span>
  );
}

export function KillKey({ agent }: { readonly agent: AgentStatus }): ReactElement {
  const model = useModel();
  return (
    <Key
      className="dbg-kill"
      title="Lock agents out of this tab at once"
      disabled={!agentIsIn(agent)}
      onClick={() => {
        model.touchControl("agentDrawer");
        killAgent();
        model.refresh();
        model.note("Agents are locked out of this tab", { tone: "caution" });
      }}
    >
      Kill
    </Key>
  );
}

function Pairing({ agent }: { readonly agent: AgentStatus }): ReactElement {
  const model = useModel();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="dbg-pairing"
      onSubmit={(event) => {
        event.preventDefault();
        setBusy(true);
        void pairAgent(code).then((paired) => {
          setBusy(false);
          if (paired) setCode("");
          model.note(paired ? "Code sent" : "That code wasn't accepted");
          model.refresh();
        });
      }}
    >
      <input
        className="dbg-input"
        aria-label="Pairing code"
        placeholder="6 characters"
        maxLength={6}
        autoComplete="off"
        spellCheck={false}
        disabled={!agent.canPair}
        value={code}
        onChange={(event) => setCode(event.target.value.trim())}
      />
      <button type="submit" className="dbg-key" disabled={!agent.canPair || busy || code.length !== 6}>
        Pair
      </button>
    </form>
  );
}

/** Seconds left, while anyone looks */
function TimeLeft({ endsAt }: { readonly endsAt: number }): ReactElement {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return <span className="dbg-faint">{Math.max(0, Math.ceil((endsAt - now) / 1000))} s left</span>;
}

function AgentDetails({ agent }: { readonly agent: AgentStatus }): ReactElement {
  const model = useModel();
  return (
    <>
      <p className="dbg-full">{AGENT_STATES[agent.state]}</p>
      <dl className="dbg-facts">
        <dt>Connection</dt>
        <dd>{agent.connected ? "connected" : "none"}</dd>
        <dt>Permission</dt>
        <dd>{agent.state === "killed" ? "off" : agent.state}</dd>
        <dt>Overrides</dt>
        <dd>{agent.overrides.join(", ") || (agent.overriding ? "active" : "none")}</dd>
      </dl>
      <Block title="Watched components">
        {agent.watches.length === 0 ? <p className="dbg-faint">None</p> : null}
        <ul className="dbg-watches">
          {agent.watches.map((watch) => (
            <li key={watch.name}>
              {watch.name} {watch.endsAt === null ? null : <TimeLeft endsAt={watch.endsAt} />}
            </li>
          ))}
        </ul>
      </Block>
      <Block title="Pairing code">
        <Pairing agent={agent} />
        {agent.canPair ? null : <p className="dbg-faint">Needs enableAgent() from @n-uf/debugsy/agent in the app.</p>}
      </Block>
      <div className="dbg-actions">
        <KillKey agent={agent} />
        <Key
          disabled={!agent.canReconnect}
          onClick={() => {
            reconnectAgent();
            model.refresh();
          }}
        >
          Reconnect
        </Key>
      </div>
    </>
  );
}

function Picked({ picked }: { readonly picked: PickedElement }): ReactElement {
  const model = useModel();
  const { label, inspection } = picked;
  return (
    <>
      <p className="dbg-full">{label}</p>
      {inspection ? (
        <>
          <dl className="dbg-facts">
            <dt>Component</dt>
            <dd>{inspection.name}</dd>
            {inspection.key === null ? null : (
              <>
                <dt>Key</dt>
                <dd>{inspection.key}</dd>
              </>
            )}
            <dt>Inside</dt>
            <dd>{inspection.parents.join(" ‹ ") || "nothing"}</dd>
          </dl>
          <Block title="Props">
            <DebugValueTree value={inspection.props} defaultOpen />
          </Block>
          {inspection.hooks.length > 0 ? (
            <Block title="Hooks">
              {inspection.hooks.map((hook, i) => (
                <DebugValueTree key={i} name={String(i)} value={hook} />
              ))}
            </Block>
          ) : null}
          {inspection.contexts.length > 0 ? (
            <Block title="Contexts">
              {inspection.contexts.map(({ name, value }, i) => (
                <DebugValueTree key={i} name={name} value={value} />
              ))}
            </Block>
          ) : null}
        </>
      ) : (
        <p className="dbg-faint">No React component found for it.</p>
      )}
      <div className="dbg-actions">
        <Key onClick={() => void model.copy(inspectionPacket(label, inspection), "for the agent")}>Copy for Agent</Key>
      </div>
    </>
  );
}

const TITLES = { agent: "Agent", picked: "Picked element", settings: "Settings" } as const;

interface DrawerProps {
  readonly content: keyof typeof TITLES;
  readonly leaving: boolean;
  readonly agent: AgentStatus;
  readonly picked: PickedElement | null;
  /** What `settings` shows */
  readonly children?: ReactNode;
}

export function Drawer({ content, leaving, agent, picked, children }: DrawerProps): ReactElement {
  const model = useModel();
  const title = TITLES[content];
  return (
    <aside className="dbg-drawer" aria-label={title} data-leaving={leaving || undefined} inert={leaving}>
      <header className="dbg-drawer-head">
        <h2 className="dbg-label">{title}</h2>
        <Key label="Close the drawer" className="dbg-square" onClick={() => model.set({ drawer: null })}>
          <CloseIcon />
        </Key>
      </header>
      <div className={content === "settings" ? "dbg-drawer-settings dbg-scroll" : "dbg-drawer-body"}>
        {content === "settings" ? children : content === "agent" ? <AgentDetails agent={agent} /> : picked ? <Picked picked={picked} /> : null}
      </div>
    </aside>
  );
}
