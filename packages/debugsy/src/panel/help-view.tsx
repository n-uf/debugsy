/**
 * The Help view: a card on the control last used, with what it is doing right now, and every topic below. A topic in
 * the list only shows its card; a control of the panel is used as ever, and the card follows.
 */
import { type ReactElement, useSyncExternalStore } from "react";
import { revealsValues } from "../core/env";
import { api } from "../core/global";
import { getDepthDescription } from "../panel-ux";
import { getDepsControl, subscribeDepsControl } from "../react/deps-control";
import { isHighlightOn, subscribeHighlight } from "../react/highlight";
import { Word } from "./controls";
import { errorGroups, renderGroups } from "./groups";
import { useModel, useView } from "./hooks";
import { isVertical, type PanelView } from "./model";
import { paneStyle, pointGroups, pointsOn } from "./module-nav";
import { levelTermOf } from "./query-terms";
import { titled } from "./settings";
import { HELP_GROUPS, HELP_TOPICS, type HelpTopicId } from "./topics";
import { type LogControls, useLogControls } from "./use-log";

interface Now {
  readonly view: PanelView;
  readonly log: LogControls;
  readonly size: number;
  readonly highlight: boolean;
  readonly depsLevel: string;
}

const onOff = (on: boolean): string => (on ? "ON" : "off");
const logs = (count: number): string => `${count} ${count === 1 ? "log" : "logs"}`;

/** What each control is doing right now, after its name */
const STATE: Readonly<Record<HelpTopicId, (now: Now) => string>> = {
  overview: ({ view, log }) => `${pointsOn(pointGroups(view.live))} points on, ${logs(log.events.length)}`,
  depth: ({ view: { depth } }) => `${depth} — ${depth === "str" ? "1,000-char string" : getDepthDescription(depth)}`,
  copy: ({ view, log }) =>
    log.events.length === 0 ? "disabled (0 visible logs)" : log.progression.hoverText(log.events.length, view.depth),
  brief: ({ log }) => (log.shown.events.length === 0 ? "disabled (0 logs)" : `ready (${logs(log.shown.events.length)})`),
  trace: ({ view }) => (view.live.events.length === 0 ? "disabled (0 logs)" : `ready (${logs(view.live.events.length)})`),
  pause: ({ log }) =>
    log.isPaused ? `paused, +${log.queued} queued` : log.scroll.isFollowing ? "live" : `held by scrolling, +${log.queued} queued`,
  mark: ({ view }) => (view.live.stopped ? "logging is stopped" : "ready"),
  pick: ({ view }) => (!revealsValues() ? "development only" : view.picking ? "waiting for a press" : "off"),
  highlight: ({ highlight }) => (revealsValues() ? `${onOff(highlight)} · dev only` : "development only"),
  health: ({ view }) => (view.live.stopped ? "logging is stopped" : api.isEnabled("system:health") ? "ready" : "system:health is off"),
  modules: ({ view }) => {
    const groups = pointGroups(view.live);
    return `${titled(paneStyle(view))} · ${pointsOn(groups)}/${groups.flatMap(({ points }) => points).length} points on`;
  },
  deps: ({ depsLevel }) => `${onOff(api.isEnabled("perf:renders"))} · level ${depsLevel}`,
  clear: ({ log }) => (log.confirming ? "press again to drop the snapshot" : logs(log.shown.events.length)),
  mode: ({ view }) => titled(view.mode),
  stream: ({ log }) => logs(log.events.length),
  timeline: ({ view }) => onOff(view.timeline),
  renders: ({ log }) => `${renderGroups(log.shown.events).length} components`,
  errors: ({ log }) => `${errorGroups(log.shown.events).length} problems`,
  expandAll: ({ view }) => `on ${view.tab === "help" ? "Stream, Renders and Errors" : titled(view.tab)}`,
  find: ({ view }) => (view.query ? `“${view.query}”${view.regex ? " as a pattern" : ""}` : "no filter"),
  tags: ({ view, log }) => {
    const chosen = log.tags.activeTags.size;
    const level = levelTermOf(view.query);
    return `${chosen ? `${chosen} chosen (${log.tags.mode})` : "all"}${level ? ` · ${level}` : ""}`;
  },
  dock: ({ view }) => titled(view.edge),
  height: ({ view, size }) => `${isVertical(view.edge) ? "width" : "height"} ${size}px`,
  theme: ({ view }) => view.theme,
  moduleNav: ({ view }) => titled(view.moduleNav),
  console: ({ view }) => onOff(view.live.console === true),
  clickOutside: ({ view }) => onOff(view.closesOutside),
  agentDrawer: ({ view }) => `agent ${view.agent.state}`,
  copyFormat: ({ view }) => view.copyFormat,
};

/** `size`: the log's height or width now, after the window's cap */
export function HelpView({ size }: { readonly size: number }): ReactElement {
  const model = useModel();
  const view = useView();
  const log = useLogControls();
  const highlight = useSyncExternalStore(subscribeHighlight, isHighlightOn);
  const { level } = useSyncExternalStore(subscribeDepsControl, getDepsControl);
  const id = view.lastControl;
  const { name, surface, does, note, related } = HELP_TOPICS[id];
  const state = STATE[id]({ view, log, size, highlight, depsLevel: level });

  const topic = (other: HelpTopicId): ReactElement => (
    <Word
      key={other}
      size="sm"
      pill
      active={other === id}
      pressed={other === id}
      label={`About ${HELP_TOPICS[other].name}`}
      onClick={() => model.touchControl(other)}
    >
      {HELP_TOPICS[other].name}
    </Word>
  );

  return (
    <div className="dbg-help dbg-scroll" aria-label="Help">
      <article key={id} className="dbg-help-card" aria-label={`Help: ${name}`}>
        <header className="dbg-help-head">
          <h2 className="dbg-help-name">{name}</h2>
          <span className="dbg-chip">{surface}</span>
          <span className="dbg-help-state">
            {name.toUpperCase()}: {state}
          </span>
        </header>
        <h3 className="dbg-label">What it does</h3>
        <p>{does}</p>
        <h3 className="dbg-label">When it&apos;s silent · good to know</h3>
        <p>{note}</p>
        <div className="dbg-help-related" role="group" aria-label="Related">
          <span className="dbg-label">Related</span>
          {related.map(topic)}
        </div>
      </article>
      <nav className="dbg-help-topics" aria-label="Topics">
        {HELP_GROUPS.map(([title, topics]) => (
          <section key={title} className="dbg-help-group" aria-label={title}>
            <h3 className="dbg-label">{title}</h3>
            <div className="dbg-presets">{topics.map(topic)}</div>
          </section>
        ))}
      </nav>
    </div>
  );
}
