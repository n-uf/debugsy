/** What agents may do here, library by library, what they are watching, and the way to pair with one or cut all off. */
import { type ReactElement, useEffect, useState } from "react";
import { agentIsIn, type AgentStatus, pairAgent, reconnectAgent } from "../agent-view";
import { Block, Facts, Word } from "../controls";
import { useModel, useView } from "../hooks";
import { AGENT_STATES, KillWord } from "../shell";

function Pairing({ agent: { canPair } }: { readonly agent: AgentStatus }): ReactElement {
  const model = useModel();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="dbg-words"
      onSubmit={(event) => {
        event.preventDefault();
        setBusy(true);
        void pairAgent(code).then((paired) => {
          setBusy(false);
          if (paired) setCode("");
          model.note(paired ? "Code sent" : "That code wasn't accepted", { tone: paired ? "ok" : "warn" });
          model.refresh();
        });
      }}
    >
      <input
        className="dbg-field dbg-code"
        aria-label="Pairing code"
        placeholder="6 characters"
        maxLength={6}
        autoComplete="off"
        spellCheck={false}
        disabled={!canPair}
        value={code}
        onChange={(event) => setCode(event.target.value.trim())}
      />
      {/* By the form, so that Enter does it too */}
      <Word type="submit" tone="led" disabled={!canPair || busy || code.length !== 6}>
        Pair
      </Word>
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

function AgentDetails(): ReactElement {
  const model = useModel();
  const { agent } = useView();
  const { state, namespaces, watches, overrides } = agent;
  return (
    <>
      <p className="dbg-full">{AGENT_STATES[state]}</p>
      <Facts
        of={[
          ["Connection", agent.connected ? "connected" : agent.awaitsCode ? "waits for its code" : "none"],
          ["Permission", state === "killed" ? "off" : state],
          ["Overrides", overrides.join(", ") || (agent.overriding ? "active" : "none")],
        ]}
      />
      {namespaces.length > 0 ? (
        <Block title="Libraries">
          <Facts label="What agents may do in each" of={namespaces.map(({ label, version, permission }) => [`${label} ${version}`, permission])} />
        </Block>
      ) : null}
      <Block title="Watched components">
        {watches.length === 0 ? <p className="dbg-faint">None</p> : null}
        <ul>
          {watches.map(({ name, endsAt }) => (
            <li key={name}>
              {name} {endsAt === null ? null : <TimeLeft endsAt={endsAt} />}
            </li>
          ))}
        </ul>
      </Block>
      <Block title="Pairing code">
        <Pairing agent={agent} />
        {agent.canPair ? null : <p className="dbg-faint">Needs enableAgent() from @n-uf/debugsy/agent in the app.</p>}
      </Block>
      <div className="dbg-words">
        {agentIsIn(agent) ? <KillWord /> : null}
        <Word
          tone="led"
          disabled={!agent.canReconnect}
          topic="agentDrawer"
          onClick={() => {
            reconnectAgent();
            model.refresh();
          }}
        >
          Reconnect
        </Word>
      </div>
    </>
  );
}

export const views = { details: AgentDetails };

export const css = ".dbg-code{width:110px;letter-spacing:.12em}.dbg-code:disabled{opacity:.6}";
