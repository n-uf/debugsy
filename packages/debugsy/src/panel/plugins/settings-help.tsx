/**
 * The settings, for the drawer; and Help: a card on the control last used, with what it is doing right now, and every
 * topic below. A topic in the list only shows its card; a control of the panel is used as ever, and the card follows.
 */
import { Fragment, type ReactElement, type ReactNode, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { getDepsControl, subscribeDepsControl } from "../../inspect/deps-control";
import { groupEvents } from "../../inspect/groups";
import { dsy } from "../../kernel/api";
import { revealsValues } from "../../kernel/env";
import { isHighlightOn, subscribeHighlight } from "../../react/highlight";
import { DEFAULT_TOGGLE, shortcutLabel } from "../../ui-dom/shortcuts";
import { THEME_NAMES } from "../../ui-dom/themes";
import { copyFormatters, reshape, setTheme } from "../actions";
import { Facts, OneOf, Word } from "../controls";
import { getDepthDescription } from "../depth";
import { counted, queuedIn, titled } from "../format";
import { useModel, useView } from "../hooks";
import { later } from "../later";
import type { PanelView } from "../model";
import { Guarded } from "../part";
import { isOn, isVertical, onIn, paneStyle, pointGroups } from "../points";
import { MODULE_NAV_STYLES, PANEL_EDGES } from "../prefs";
import { levelTermOf } from "../query-terms";
import { HELP_GROUPS, HELP_TOPICS, type HelpTopicId } from "../topics";
import { type LogState, useLogState, usePluginContext } from "../use-log";

/** The log's height or width as it is, and the most it may have: the kit's resize edge knows both */
function useSize(): readonly [size: number, max: number] {
  const { host } = useModel();
  const read = useCallback((): string => {
    const edge = host.shadowRoot.querySelector(".dbg-edge");
    return ["now", "max"].map((name) => edge?.getAttribute(`aria-value${name}`)).join();
  }, [host]);
  const [now, setNow] = useState(read);
  useEffect(() => {
    const look = (): void => setNow(read());
    look();
    const observer = new MutationObserver(look);
    observer.observe(host.container, { subtree: true, attributeFilter: ["aria-valuenow", "aria-valuemax"] });
    return () => observer.disconnect();
  }, [host, read]);
  const [size = 0, max = 0] = now.split(",").map(Number);
  return [size, max];
}

const pointsOf = ({ live }: PanelView): readonly [on: number, all: number] =>
  pointGroups(live).reduce<[number, number]>(([on, all], { points }) => [on + onIn(points), all + points.length], [0, 0]);

// =============================================================================
// Settings
// =============================================================================

/** A titled block, divided from the next by a hairline */
const Section = ({ title, children }: { readonly title: string; readonly children: ReactNode }): ReactElement => (
  <section className="dbg-section" aria-label={title}>
    <h2 className="dbg-label dbg-section-title">{title}</h2>
    {children}
  </section>
);

interface SwitchProps {
  readonly name: string;
  readonly on: boolean;
  readonly hint: string;
  readonly topic: HelpTopicId;
  onChange(on: boolean): void;
}

const Switch = ({ name, on, onChange, ...rest }: SwitchProps): ReactElement => (
  <Word {...rest} lamp={on ? "led" : "off"} on={on} onClick={() => onChange(!on)}>
    {name}
  </Word>
);

/** The way to open a trace file without dragging it: the keyboard's, and a screen reader's */
function ImportTrace(): ReactElement {
  const model = useModel();
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Word hint="Open a .debugsy.json file to read it here" topic="trace" onClick={() => input.current?.click()}>
        Import trace
      </Word>
      <input
        ref={input}
        type="file"
        hidden
        accept=".json,application/json"
        aria-label="Trace file"
        onChange={(event) => {
          const file = event.target.files?.[0];
          // So that the same file can be picked again
          event.target.value = "";
          if (file) later(model, () => import("./replay"), ({ importTrace }) => importTrace(model, file));
        }}
      />
    </>
  );
}

function Settings(): ReactElement {
  const model = useModel();
  const ctx = usePluginContext();
  const view = useView();
  const { theme, copyFormat, live, drawer, closesOutside, moduleNav, edge, loaded } = view;
  const { events, liveEvents } = useLogState();
  const [size, max] = useSize();
  const total = live.events.length;
  const vertical = isVertical(edge);
  const axis = vertical ? "Width" : "Height";
  const mod = /mac|iphone|ipad/i.test(navigator.platform) ? "⌘" : "Ctrl+";
  const { shortcut = DEFAULT_TOGGLE } = model.props();
  const stat = (value: number | string, tone?: "led" | "warn" | false): ReactElement => (
    <span className="dbg-stat-value" data-tone={tone || undefined}>
      {value}
    </span>
  );
  const named = <T extends string>(names: readonly T[]) => names.map((name) => [name, titled(name)] as const);
  return (
    <>
      <Section title="Info">
        <Facts
          of={[
            ["Total", stat(total)],
            ["Filtered", stat(liveEvents.length, liveEvents.length !== total && "led")],
            // What is on screen: another number than the live log's while it is held still
            ["Active", stat(events.length, events.length !== liveEvents.length && "warn")],
            ["Points", stat(pointsOf(view)[0], "led")],
            [axis, stat(`${size}px`)],
          ]}
        />
      </Section>
      <Section title={axis}>
        <OneOf
          label="Size"
          options={[...(vertical ? [360, 440, 560] : [200, 400, 600]), [max, "Max"]]}
          value={size}
          topic="height"
          onChoose={(next) => model.set({ [vertical ? "width" : "height"]: next })}
        />
      </Section>
      <Section title="Theme">
        <OneOf label="Colours" options={THEME_NAMES} value={theme} topic="theme" onChoose={(next) => setTheme(model, next)} />
        <OneOf label="Module style" options={named(MODULE_NAV_STYLES)} value={moduleNav} topic="moduleNav" onChoose={(next) => reshape(model, { moduleNav: next })} />
        <OneOf label="Panel dock" options={named(PANEL_EDGES)} value={edge} topic="dock" onChoose={(next) => reshape(model, { edge: next })} />
      </Section>
      <Section title="Shortcuts">
        <Facts
          of={[
            ...(shortcut ? [["Tray, then the full log", <kbd key="">{shortcutLabel(shortcut)}</kbd>] as const] : []),
            ["Every command", <kbd key="">{mod}K</kbd>],
            ["Find", <kbd key="">/</kbd>],
            ["Copy the row, as a long press", <kbd key="">C</kbd>],
            ["Select the rows", <kbd key="">{mod}A</kbd>],
            ["Clear the text, then close", <kbd key="">Esc</kbd>],
          ]}
        />
      </Section>
      <Section title="Settings">
        <Switch
          name="Console"
          on={!!live.console}
          hint="Repeat the log in the browser's console"
          topic="console"
          onChange={(on) => {
            dsy.setConsole(on);
            model.refresh();
          }}
        />
        <Switch
          name="Click outside closes"
          on={closesOutside}
          hint="A press on the page closes the full panel"
          topic="clickOutside"
          onChange={(on) => model.set({ closesOutside: on })}
        />
        {process.env.NODE_ENV === "production" ? null : (
          <Switch
            name="Agent details"
            on={drawer === "agent"}
            hint="The agent's connection, permission and pairing code"
            topic="agentDrawer"
            onChange={() => model.set({ drawer: "agent" })}
          />
        )}
        <ImportTrace />
        <OneOf
          label="Copy as"
          options={["ndjson", "json", ...copyFormatters(model).map(({ id, label }) => [id, label] as const)]}
          value={copyFormat}
          topic="copyFormat"
          onChoose={(next) => model.set({ copyFormat: next })}
        >
          <span className="dbg-label">Copy as</span>
        </OneOf>
      </Section>
      {Object.entries(loaded).map(([id, { SettingsSection }]) =>
        SettingsSection ? (
          <Section key={id} title={titled(id)}>
            <Guarded name={`${titled(id)} settings`}>
              <SettingsSection ctx={ctx} />
            </Guarded>
          </Section>
        ) : null,
      )}
    </>
  );
}

// =============================================================================
// Help
// =============================================================================

const onOff = (on: boolean): string => (on ? "ON" : "off");
const logs = (count: number): string => counted(count, "log");
const ready = (count: number, what = "logs"): string => (count ? `ready (${logs(count)})` : `disabled (0 ${what})`);
const isStopped = ({ live }: PanelView): string => (live.stopped ? "logging is stopped" : "ready");

/** Hooks log nothing in a live site: there are no settings of theirs there, and a production bundle has none of the code */
const depsState = (): string => (process.env.NODE_ENV === "production" ? "development only" : `level ${getDepsControl().level}`);
const subscribeDeps: typeof subscribeDepsControl = process.env.NODE_ENV === "production" ? () => () => {} : subscribeDepsControl;

/** What each control is doing right now, after its name */
const STATE: Readonly<Record<HelpTopicId, (view: PanelView, log: LogState, size: number) => string>> = {
  overview: (view, { events }) => `${pointsOf(view)[0]} points on, ${logs(events.length)}`,
  depth: ({ depth }) => `${depth} — ${getDepthDescription(depth)}`,
  copy: (_, { events }) => ready(events.length, "visible logs"),
  brief: (_, { shown }) => ready(shown.events.length),
  trace: ({ live }) => ready(live.events.length),
  pause: ({ live }, { isPaused, scroll, shown }) =>
    isPaused || !scroll.isFollowing ? `${isPaused ? "paused" : "held by scrolling"}, ${queuedIn(shown, live)} queued` : "live",
  mark: isStopped,
  pick: ({ picking }) => (!revealsValues() ? "development only" : picking ? "waiting for a press" : "off"),
  highlight: () => (revealsValues() ? `${onOff(isHighlightOn())} · dev only` : "development only"),
  health: (view) => (isOn("system:health") || view.live.stopped ? isStopped(view) : "system:health is off"),
  modules: (view) => `${titled(paneStyle(view))} · ${pointsOf(view).join("/")} points on`,
  deps: () => `${onOff(isOn("perf:renders"))} · ${depsState()}`,
  clear: (_, { confirming, shown }) => (confirming ? "press again to drop the snapshot" : logs(shown.events.length)),
  mode: ({ mode }) => titled(mode),
  stream: (_, { events }) => logs(events.length),
  timeline: ({ timeline }) => onOff(timeline),
  renders: (_, { shown }) => counted(groupEvents(shown.events).renders.length, "component"),
  errors: (_, { shown }) => counted(groupEvents(shown.events).errors.length, "problem"),
  expandAll: ({ tab }) => `on ${tab === "help" ? "Stream, Renders and Errors" : titled(tab)}`,
  find: ({ query, regex }) => (query ? `“${query}”${regex ? " as a pattern" : ""}` : "no filter"),
  tags: ({ tags: { active, mode }, query }) => [active.size ? `${active.size} chosen (${mode})` : "all", levelTermOf(query)].filter(Boolean).join(" · "),
  dock: ({ edge }) => titled(edge),
  height: ({ edge }, _, size) => `${isVertical(edge) ? "width" : "height"} ${size}px`,
  theme: ({ theme }) => theme,
  moduleNav: ({ moduleNav }) => titled(moduleNav),
  console: ({ live }) => onOff(!!live.console),
  clickOutside: ({ closesOutside }) => onOff(closesOutside),
  agentDrawer: ({ agent }) => `agent ${agent.state}`,
  copyFormat: ({ copyFormat }) => copyFormat,
};

function Help(): ReactElement {
  const model = useModel();
  const view = useView();
  const log = useLogState();
  const [size] = useSize();
  useSyncExternalStore(subscribeHighlight, isHighlightOn);
  useSyncExternalStore(subscribeDeps, depsState);
  const id = view.lastControl;
  const [name, surface, does, note, related] = HELP_TOPICS[id];
  const topics = (ids: readonly HelpTopicId[]): ReactElement[] =>
    ids.map((other) => (
      <Word key={other} pill on={other === id} label={`About ${HELP_TOPICS[other][0]}`} onClick={() => model.set({ lastControl: other })}>
        {HELP_TOPICS[other][0]}
      </Word>
    ));
  return (
    <div className="dbg-help dbg-page dbg-scroll" aria-label="Help">
      <article key={id} className="dbg-help-card dbg-box dbg-block" aria-label={`Help: ${name}`}>
        <header className="dbg-help-head dbg-words">
          <h2 className="dbg-help-name">{name}</h2>
          <span className="dbg-tag">{surface}</span>
          <span className="dbg-help-state">
            {name.toUpperCase()}: {STATE[id](view, log, size)}
          </span>
        </header>
        <h3 className="dbg-label">What it does</h3>
        <p>{does}</p>
        <h3 className="dbg-label">When it&apos;s silent · good to know</h3>
        <p>{note}</p>
        <div className="dbg-words dbg-help-related" role="group" aria-label="Related">
          <span className="dbg-label">Related</span>
          {topics(related)}
        </div>
      </article>
      <nav className="dbg-help-topics" aria-label="Topics">
        {HELP_GROUPS.map(([title, ids]) => (
          <section key={title} className="dbg-help-group" aria-label={title}>
            <h3 className="dbg-label">{title}</h3>
            <div className="dbg-words">{topics(ids)}</div>
          </section>
        ))}
      </nav>
    </div>
  );
}

export const views = { settings: Settings, help: Help };

export const css =
  ".dbg-section{display:flex;flex-direction:column;align-items:start;gap:4px;padding-bottom:9px;border-bottom:1px solid var(--ui-line)}" +
  ".dbg-section:last-child{border:0}" +
  ".dbg-section>.dbg-facts{width:100%}" +
  ".dbg-section>.dbg-words+.dbg-words{margin-top:6px}" +
  ".dbg-stat-value{color:var(--tone,var(--ui-fg))}" +
  ".dbg-help{font:12px/1.45 system-ui,sans-serif}" +
  ".dbg-help-card{flex:none;gap:5px;max-width:720px;background:var(--ui-raised);box-shadow:inset 3px 0 var(--ui-accent),inset 0 0 0 1px var(--ui-line)}" +
  ".dbg-help-head{gap:4px 10px}" +
  ".dbg-help-name{font-size:13px}" +
  ".dbg-help-state{margin-left:auto;font:11px/1.4 var(--mono);color:var(--ui-accent)}" +
  ".dbg-help-topics{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:12px}";
