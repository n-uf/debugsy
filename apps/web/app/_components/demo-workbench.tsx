"use client";

import { dsy } from "@n-uf/debugsy";
import { highlightRenders } from "@n-uf/debugsy/react";
import type React from "react";
import { useState, useSyncExternalStore } from "react";
import { resetDemoLog, SAMPLE_LOG_COUNT } from "../_lib/register-demo-modules";
import { AgentCard, AvoidableCard, ErrorCard, RedactCard, SlowCard, StormCard } from "./demo-cards";
import { IS_PROD } from "./demo-parts";
import { CrashCard, StoreCard, WaterfallCard } from "./demo-probes";
import { ensureDemoPanelOpen } from "./open-panel-button";
import "./demo.css";

const eventCount = (): number => dsy.getSnapshot().events.length;

/** On its own, so that a new event renders this number and nothing else on the page. */
function EventCount(): React.ReactElement {
  const count = useSyncExternalStore(dsy.subscribe, eventCount, () => SAMPLE_LOG_COUNT);
  return (
    <span className="g-demo-count">
      <i aria-hidden="true" />
      <b>{count}</b> {count === 1 ? "event" : "events"}
    </span>
  );
}

function FlashToggle(): React.ReactElement {
  const [on, setOn] = useState(!IS_PROD);
  return (
    <button
      type="button"
      id="toggle-render-flashes"
      className="g-btn g-switch"
      role="switch"
      aria-checked={on}
      disabled={IS_PROD}
      title={
        IS_PROD
          ? "highlightRenders() does nothing in a production build, like this one"
          : "highlightRenders(): outline a tracked component each time it renders"
      }
      onClick={() => {
        highlightRenders(!on);
        setOn(!on);
      }}
    >
      Render flashes <b>{IS_PROD ? "dev only" : on ? "on" : "off"}</b>
    </button>
  );
}

/** "Try it live": nine cards, each firing a real scenario of the library into the docked panel. */
export function DemoWorkbench(): React.ReactElement {
  return (
    <section id="demo" className="g-cell g-sec g-demo" aria-labelledby="demo-h">
      <h2 id="demo-h" tabIndex={-1}>
        Try it live
      </h2>
      <p className="g-demo-sub">
        Every click runs real @n-uf/debugsy v2 APIs into the panel below: full values in development, shape labels in
        production, and what looks like a secret is redacted in both.
      </p>
      <div className="g-demo-bar" role="group" aria-label="Demo log">
        <EventCount />
        <button type="button" id="open-panel" className="g-btn" onClick={() => ensureDemoPanelOpen()}>
          Open panel
        </button>
        <FlashToggle />
        <button type="button" id="reset-log" className="g-btn" onClick={resetDemoLog}>
          Reset log
        </button>
      </div>
      <div className="g-demo-grid">
        <AvoidableCard />
        <StormCard />
        <RedactCard />
        <SlowCard />
        <ErrorCard />
        <AgentCard />
        <StoreCard />
        <WaterfallCard />
        <CrashCard />
      </div>
    </section>
  );
}
