/** The full panel's body: the views, the action rail and the sidebar. */
import { type ReactElement, type Ref, useMemo, useState, useSyncExternalStore } from "react";
import { revealsValues } from "../core/env";
import { api } from "../core/global";
import type { DebugsyTheme, ShortcutSpec } from "./types";
import { DEPTH_SETTINGS, getDepthDescription, getDepthSegments } from "../panel-ux";
import { highlightRenders, isHighlightOn, subscribeHighlight } from "../react/highlight";
import { agentSummary } from "./agent-summary";
import { Word, WordDivider } from "./controls";
import { downloadTrace } from "./copy";
import { Drawer } from "./drawer";
import { ErrorsView, MAX_GROUPS, RendersView } from "./group-views";
import { errorGroups, isProblem, renderGroups } from "./groups";
import { useModel, usePresence, useView } from "./hooks";
import type { PanelModel, PanelView } from "./model";
import { freeTextOf, LEVEL_TERMS, levelTermOf, withLevelTerm } from "./query-terms";
import { shortcutLabel } from "./shortcuts";
import { StreamView } from "./stream-view";
import { useLogControls } from "./use-log";
import { ShortcutList, SidebarSection, StatList } from "./window";

/** As long as the drawer's animation */
const DRAWER_MS = 160;
/** As long as `dbg-k-unfade` */
const MODES_MS = 140;

/** The longer of the two labels of one word */
const COLLAPSE_ALL = "Collapse all";

const VIEWS = [
  ["stream", "Stream"],
  ["timeline", "Timeline"],
  ["renders", "Renders"],
  ["errors", "Errors"],
] as const;
type ViewId = (typeof VIEWS)[number][0];

const viewOf = ({ tab, timeline }: PanelView): ViewId => (tab === "stream" && timeline ? "timeline" : tab);
const showView = (model: PanelModel, id: ViewId): void =>
  model.set(id === "stream" || id === "timeline" ? { tab: "stream", timeline: id === "timeline" } : { tab: id });

const THEMES: readonly DebugsyTheme[] = ["dark", "light", "system", "surface", "paper", "contrast"];
const HEIGHTS = [200, 400, 600] as const;

// =============================================================================
// The views
// =============================================================================

interface Expansion<K> {
  readonly expanded: ReadonlySet<K>;
  readonly isEmpty: boolean;
  /** Every row there is now is open */
  readonly isAllOpen: boolean;
  onExpand(key: K, open: boolean): void;
  toggleAll(): void;
}

/** Which rows of a view are open. Each opens on its own, and stays open while another view is on screen. */
function useExpansion<K>(keys: readonly K[]): Expansion<K> {
  const [expanded, setExpanded] = useState<ReadonlySet<K>>(() => new Set());
  const isAllOpen = useMemo(() => keys.length > 0 && keys.every((key) => expanded.has(key)), [keys, expanded]);
  return {
    expanded,
    isEmpty: keys.length === 0,
    isAllOpen,
    onExpand: (key, open) =>
      setExpanded((old) => {
        const next = new Set(old);
        if (open) next.add(key);
        else next.delete(key);
        return next;
      }),
    toggleAll: () => setExpanded(new Set(isAllOpen ? [] : keys)),
  };
}

interface ViewStripProps {
  readonly hasErrors: boolean;
  /** Of the view on screen */
  readonly isEmpty: boolean;
  readonly isAllOpen: boolean;
  onToggleAll(): void;
}

/** The views as tabs, above the log; how the stream is shown; and every row of the view at once */
function ViewStrip({ hasErrors, isEmpty, isAllOpen, onToggleAll }: ViewStripProps): ReactElement {
  const model = useModel();
  const { tab, timeline } = useView();
  const [hasModes, leaving] = usePresence(tab === "stream", false, MODES_MS);
  return (
    <div className="dbg-views" role="group" aria-label="View">
      <Word active={tab === "stream"} pressed={tab === "stream"} onClick={() => model.set({ tab: "stream" })}>
        Stream
      </Word>
      <Word active={tab === "renders"} pressed={tab === "renders"} onClick={() => model.set({ tab: "renders" })}>
        Renders
      </Word>
      <Word
        active={tab === "errors"}
        pressed={tab === "errors"}
        endLamp={hasErrors ? "error" : "off"}
        onClick={() => model.set({ tab: "errors" })}
      >
        Errors
      </Word>
      {hasModes ? (
        <div className="dbg-view-modes" role="group" aria-label="Stream as" data-leaving={leaving || undefined} inert={leaving}>
          <WordDivider />
          <Word size="sm" pill active={!timeline} pressed={!timeline} onClick={() => showView(model, "stream")}>
            List
          </Word>
          <Word size="sm" pill active={timeline} pressed={timeline} onClick={() => showView(model, "timeline")}>
            Timeline
          </Word>
        </div>
      ) : null}
      <div className="dbg-view-all">
        <Word
          size="sm"
          disabled={isEmpty}
          swaps={COLLAPSE_ALL.length}
          hint={isAllOpen ? "Close every row of this view" : "Open every row of this view"}
          onClick={onToggleAll}
        >
          {isAllOpen ? COLLAPSE_ALL : "Expand all"}
        </Word>
      </div>
    </div>
  );
}

const NONE: readonly never[] = [];

export function Content({ onFind }: { onFind(): void }): ReactElement {
  const { tab, drawer, agent, picked } = useView();
  const { shown, events, scroll } = useLogControls();
  const hasErrors = useMemo(() => shown.events.some(isProblem), [shown]);
  const [drawn, leaving] = usePresence(drawer, null, DRAWER_MS);

  // Only the view on screen is worked out
  const renders = useMemo(() => (tab === "renders" ? renderGroups(shown.events) : NONE), [tab, shown]);
  const errors = useMemo(() => (tab === "errors" ? errorGroups(shown.events) : NONE), [tab, shown]);
  const streamRows = useExpansion(useMemo(() => (tab === "stream" ? events.map(({ seq }) => seq) : NONE), [tab, events]));
  const renderRows = useExpansion(useMemo(() => renders.slice(0, MAX_GROUPS).map(({ component }) => component), [renders]));
  const errorRows = useExpansion(useMemo(() => errors.slice(0, MAX_GROUPS).map(({ key }) => key), [errors]));
  const rows = { stream: streamRows, renders: renderRows, errors: errorRows }[tab];

  return (
    <div className="dbg-content">
      <main className="dbg-main">
        <ViewStrip
          hasErrors={hasErrors}
          isEmpty={rows.isEmpty}
          isAllOpen={rows.isAllOpen}
          onToggleAll={() => {
            // Whoever opens rows reads them, as by a click on one
            if (tab === "stream" && !rows.isAllOpen) scroll.unpin();
            rows.toggleAll();
          }}
        />
        {tab === "stream" ? <StreamView onFind={onFind} expanded={streamRows.expanded} onExpand={streamRows.onExpand} /> : null}
        {tab === "renders" ? <RendersView groups={renders} expanded={renderRows.expanded} onExpand={renderRows.onExpand} /> : null}
        {tab === "errors" ? <ErrorsView groups={errors} expanded={errorRows.expanded} onExpand={errorRows.onExpand} /> : null}
      </main>
      {drawn ? <Drawer content={drawn} leaving={leaving} agent={agent} picked={picked} /> : null}
    </div>
  );
}

// =============================================================================
// The rail
// =============================================================================

const SHARED = { size: "sm", block: true, align: "center" } as const;

/** How deep a copy goes: a click goes one step deeper, and after `all` back to `str` */
function Depth(): ReactElement {
  const model = useModel();
  const { depth } = useView();
  const next = DEPTH_SETTINGS[(DEPTH_SETTINGS.indexOf(depth) + 1) % DEPTH_SETTINGS.length]!;
  return (
    <div className="dbg-depth">
      <span className="dbg-label" aria-hidden="true">
        Depth
      </span>
      <Word
        {...SHARED}
        segments={getDepthSegments(depth)}
        swaps={3}
        label={`Depth of a copy: ${depth}, ${getDepthDescription(depth)}`}
        hint={`Copy depth: ${getDepthDescription(depth)}. Click for ${next}`}
        onClick={() => {
          model.set({ depth: next });
          model.note(`Copy depth: ${getDepthDescription(next)}`);
        }}
      >
        {depth}
      </Word>
    </div>
  );
}

function Highlight(): ReactElement {
  const model = useModel();
  const isOn = useSyncExternalStore(subscribeHighlight, isHighlightOn);
  return (
    <Word
      {...SHARED}
      tone={isOn ? "led" : undefined}
      pressed={isOn}
      hint="Flash the components tracked with { highlight: true } as they render"
      onClick={() => {
        highlightRenders(!isOn);
        model.note(`Render highlight ${isOn ? "off" : "on"}`);
      }}
    >
      Highlight
    </Word>
  );
}

/** The narrow column of actions between the log and the sidebar. Each says in the tray's readout what it does. */
export function Rail(): ReactElement {
  const model = useModel();
  const { picking, depth } = useView();
  const { shown, events, isPaused, progression, confirming, pause, resume, clear, copyNext, captureHealth } = useLogControls();
  return (
    <div className="dbg-rail">
      <div className="dbg-actions" role="group" aria-label="Log">
        <Depth />
        <Word
          {...SHARED}
          disabled={events.length === 0}
          progress={progression.progress}
          hint={progression.hoverText(events.length, depth)}
          onClick={copyNext}
        >
          Copy
        </Word>
        <Word
          {...SHARED}
          disabled={shown.events.length === 0}
          label="Copy for Agent"
          hint="Copy for Agent: errors, renders and the last lines as text"
          onClick={() => void model.copy(agentSummary(shown.events, events), "a summary for the agent")}
        >
          Agent
        </Word>
        <Word {...SHARED} hint="Save the whole log as a .debugsy.json file" onClick={() => model.note(`Saved ${downloadTrace(api.exportTrace())}`, { tone: "ok" })}>
          Trace
        </Word>
        <Word
          {...SHARED}
          tone={isPaused ? "warn" : undefined}
          hint={isPaused ? "Go on with the live log" : "Hold the view still; logging goes on"}
          onClick={() => {
            if (!isPaused) return pause();
            resume();
            model.note("Log rendering resumed", { tone: "ok" });
          }}
        >
          {isPaused ? "Resume" : "Pause"}
        </Word>
        <Word {...SHARED} hint="Put a line into the log here" onClick={model.mark}>
          Mark
        </Word>
        {revealsValues() ? (
          <>
            <Word
              {...SHARED}
              tone={picking ? "led" : undefined}
              pressed={picking}
              label="Pick an element on the page"
              hint="Pick an element on the page and see its component"
              onClick={() => model.set({ picking: !picking })}
            >
              Pick
            </Word>
            <Highlight />
          </>
        ) : null}
        <Word {...SHARED} hint="Log the page's memory, size and what debugsy holds" onClick={captureHealth}>
          Health
        </Word>
        <Word
          {...SHARED}
          tone={confirming ? "warn" : undefined}
          hint={confirming ? "Drop the snapshot and follow the log" : "Empty the log"}
          onClick={clear}
        >
          {confirming ? "Clear 2" : "Clear"}
        </Word>
      </div>
    </div>
  );
}

// =============================================================================
// The sidebar
// =============================================================================

function Find({ findRef }: { readonly findRef: Ref<HTMLInputElement> }): ReactElement {
  const model = useModel();
  const { query, regex } = useView();
  const { error } = useLogControls();
  // The filter is the stream's: whoever types one wants to see it
  const find = (next: string): void => model.set({ query: next, tab: "stream" });
  const level = levelTermOf(query);
  return (
    <>
      <div className="dbg-find-row">
        <input
          ref={findRef}
          className="dbg-field"
          type="text"
          data-dbg-query=""
          aria-label="Find in the log"
          aria-invalid={error !== null}
          title="point:auth:*  level:warn,error  kind:render  tag:x  -tag:noise  text  /pattern/. Esc clears."
          placeholder="level: point: tag: /re/"
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(event) => find(event.target.value)}
        />
        <Word pill active={regex} pressed={regex} label="Take the text as a pattern" onClick={() => model.set({ regex: !regex })}>
          .*
        </Word>
      </div>
      <div className="dbg-presets" role="group" aria-label="Log level">
        {LEVEL_TERMS.map(([term, name]) => (
          <Word key={name} size="sm" pill active={level === term} pressed={level === term} onClick={() => find(withLevelTerm(query, term))}>
            {name}
          </Word>
        ))}
      </div>
    </>
  );
}

/** Every tag seen so far; the text in the find field narrows the offer. Nothing where no event had one. */
function TagFilter(): ReactElement | null {
  const { query } = useView();
  const { tags } = useLogControls();
  const { activeTags, mode } = tags;
  // Stays while one is chosen, so that it can be let go
  if (tags.tags.length === 0 && activeTags.size === 0) return null;
  const isChosen = activeTags.size > 0;
  return (
    <SidebarSection title="Tags">
      <div className="dbg-tag-bar">
        <Word
          size="sm"
          tone={isChosen ? "caution" : "led"}
          label={isChosen ? "Clr: let go of every tag" : "All: showing every tag"}
          hint={isChosen ? "Let go of every tag" : "No tag is chosen: every line shows"}
          onClick={tags.clearTags}
        >
          {isChosen ? "Clr" : "All"}
        </Word>
        <Word
          size="sm"
          tone={mode === "and" ? "led" : "warn"}
          swaps={3}
          label={mode === "and" ? "AND: a line needs every chosen tag" : "OR: a line needs any chosen tag"}
          hint={mode === "and" ? "AND: a line needs every chosen tag" : "OR: a line needs any chosen tag"}
          onClick={() => tags.setMode(mode === "and" ? "or" : "and")}
        >
          {mode}
        </Word>
        <Word size="sm" tone="caution" label="Rst: list the tags of the log as it is now" hint="List the tags of the log as it is now" onClick={tags.refresh}>
          Rst
        </Word>
      </div>
      <div className="dbg-tags" role="group" aria-label="Tags in the log">
        {tags.visibleTags(freeTextOf(query)).map((tag) => (
          <button
            key={tag}
            type="button"
            className="dbg-log-tag"
            title={tag}
            aria-pressed={activeTags.has(tag)}
            onClick={() => tags.toggleTag(tag)}
          >
            {tag}
          </button>
        ))}
      </div>
    </SidebarSection>
  );
}

const isMac = (): boolean => /mac|iphone|ipad/i.test(navigator.platform);

const keysOf = (spec: ShortcutSpec): string => {
  const label = shortcutLabel(spec);
  if (!isMac()) return label;
  return label.replace("Ctrl+", "⌃").replace("Alt+", "⌥").replace("Shift+", "⇧").replace("Meta+", "⌘");
};

interface SwitchProps {
  readonly on: boolean;
  readonly children: string;
  readonly hint: string;
  onChange(on: boolean): void;
}

const Switch = ({ on, children, hint, onChange }: SwitchProps): ReactElement => (
  <Word size="sm" lamp={on ? "on" : "off"} active={on} pressed={on} hint={hint} onClick={() => onChange(!on)}>
    {children}
  </Word>
);

interface SidebarProps {
  readonly points: number;
  readonly height: number;
  readonly maxHeight: number;
  readonly findRef: Ref<HTMLInputElement>;
}

/** The raised column on the right */
export function Sidebar({ points, height, maxHeight, findRef }: SidebarProps): ReactElement {
  const model = useModel();
  const view = useView();
  const { events, liveEvents } = useLogControls();
  const { theme, copyFormat, live, drawer, closesOutside, shortcut } = view;
  const setHeight = (next: number): void => model.set({ height: next });
  const total = live.events.length;
  return (
    <aside className="dbg-sidebar dbg-scroll" aria-label="Log settings">
      <SidebarSection title="View">
        <div className="dbg-presets">
          {VIEWS.map(([id, name]) => (
            <Word key={id} size="sm" pill active={viewOf(view) === id} pressed={viewOf(view) === id} onClick={() => showView(model, id)}>
              {name}
            </Word>
          ))}
        </div>
      </SidebarSection>
      <SidebarSection title="Find">
        <Find findRef={findRef} />
      </SidebarSection>
      <TagFilter />
      <SidebarSection title="Info">
        <StatList
          items={[
            { label: "Total", value: total },
            { label: "Filtered", value: liveEvents.length, tone: liveEvents.length === total ? undefined : "led" },
            // What is on screen: another number than the live log's while it is held still
            { label: "Active", value: events.length, tone: events.length === liveEvents.length ? undefined : "warn" },
            { label: "Points", value: points, tone: "led" },
            { label: "Height", value: `${height}px` },
          ]}
        />
      </SidebarSection>
      <SidebarSection title="Height">
        <div className="dbg-presets">
          {HEIGHTS.map((preset) => (
            <Word key={preset} size="sm" pill active={height === preset} pressed={height === preset} onClick={() => setHeight(preset)}>
              {preset}
            </Word>
          ))}
          <Word size="sm" pill active={height === maxHeight} pressed={height === maxHeight} onClick={() => setHeight(maxHeight)}>
            Max
          </Word>
        </div>
      </SidebarSection>
      <SidebarSection title="Theme">
        <div className="dbg-presets">
          {THEMES.map((name) => (
            <Word key={name} size="sm" pill active={theme === name} pressed={theme === name} onClick={() => model.setTheme(name)}>
              {name}
            </Word>
          ))}
        </div>
      </SidebarSection>
      <SidebarSection title="Shortcuts">
        <ShortcutList
          items={[
            ...(shortcut ? [[keysOf(shortcut), "Cycle"] as const] : []),
            ["/", "Find"],
            ["C", "Copy the row, as a long press"],
            [isMac() ? "⌘A" : "Ctrl+A", "Select the rows"],
            ["Esc", "Clear the text, then close"],
          ]}
        />
      </SidebarSection>
      <SidebarSection title="Settings">
        <div className="dbg-settings">
          <Switch
            on={live.console === true}
            hint="Repeat the log in the browser's console"
            onChange={(on) => {
              api.setConsole(on);
              model.refresh();
              model.note(`Console: ${on ? "on" : "off"}`);
            }}
          >
            Console
          </Switch>
          <Switch
            on={closesOutside}
            hint="A press on the page closes the full panel"
            onChange={(on) => {
              model.set({ closesOutside: on });
              model.note(`Click outside: ${on ? "on" : "off"}`);
            }}
          >
            Click outside closes
          </Switch>
          <Switch
            on={drawer === "agent"}
            hint="The agent's connection, permission and pairing code"
            onChange={(on) => model.set({ drawer: on ? "agent" : null })}
          >
            Agent details
          </Switch>
          <div className="dbg-presets" role="group" aria-label="Copy as">
            <span className="dbg-label" style={{ padding: "2px 4px" }}>
              Copy as
            </span>
            {(["ndjson", "json"] as const).map((format) => (
              <Word
                key={format}
                size="sm"
                pill
                active={copyFormat === format}
                pressed={copyFormat === format}
                onClick={() => model.set({ copyFormat: format })}
              >
                {format}
              </Word>
            ))}
          </div>
        </div>
      </SidebarSection>
    </aside>
  );
}
