/** The full panel's body: the views' bar, the views, the action rail and the drawer. */
import { type ReactElement, type Ref, type RefObject, useMemo, useState, useSyncExternalStore } from "react";
import { revealsValues } from "../core/env";
import { api } from "../core/global";
import { DEPTH_SETTINGS, getDepthDescription, getDepthSegments } from "../panel-ux";
import { type Fanout, fanoutsIn } from "../react/fanout";
import { highlightRenders, isHighlightOn, subscribeHighlight } from "../react/highlight";
import { agentSummary } from "./agent-summary";
import { Notice, Word, WordDivider } from "./controls";
import { downloadTrace } from "./copy";
import { Drawer } from "./drawer";
import { ErrorsView, MAX_GROUPS, RendersView } from "./group-views";
import { errorGroups, isProblem, renderGroups } from "./groups";
import { HelpView } from "./help-view";
import { useModel, usePresence, useView } from "./hooks";
import type { PanelTab } from "./model";
import { freeTextOf, LEVEL_TERMS, levelTermOf, withLevelTerm } from "./query-terms";
import { SettingsSections } from "./settings";
import { StreamView } from "./stream-view";
import { useLogControls } from "./use-log";

/** As long as the drawer's animation */
const DRAWER_MS = 160;
/** As long as `dbg-k-unfade` */
const MODES_MS = 140;
/** As long as `dbg-k-fold`: the filters leaving */
const FOLD_MS = 180;

/** The longer of the two labels of one word */
const COLLAPSE_ALL = "Collapse all";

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

/**
 * Which rows of a view are open. Each opens on its own, and stays open while another view is on screen. Another log,
 * a trace file or the app's own again, starts with all closed: its rows only share their numbers with these.
 */
function useExpansion<K>(keys: readonly K[], source: unknown): Expansion<K> {
  const [expanded, setExpanded] = useState<ReadonlySet<K>>(() => new Set());
  const [of, setOf] = useState(source);
  if (of !== source) {
    setOf(source);
    setExpanded(new Set());
  }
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
    // Opening or closing all keeps what a filter hides as it was
    toggleAll: () =>
      setExpanded((old) => {
        if (!isAllOpen) return new Set([...old, ...keys]);
        const next = new Set(old);
        for (const key of keys) next.delete(key);
        return next;
      }),
  };
}

interface ExpandAllProps {
  /** Of the view on screen */
  readonly isEmpty: boolean;
  readonly isAllOpen: boolean;
  onToggleAll(): void;
}

/** Every row of the view at once */
function ExpandAll({ isEmpty, isAllOpen, onToggleAll }: ExpandAllProps): ReactElement {
  return (
    <div className="dbg-view-all">
      <Word
        size="sm"
        disabled={isEmpty}
        swaps={COLLAPSE_ALL.length}
        hint={isAllOpen ? "Close every row of this view" : "Open every row of this view"}
        topic="expandAll"
        onClick={onToggleAll}
      >
        {isAllOpen ? COLLAPSE_ALL : "Expand all"}
      </Word>
    </div>
  );
}

// =============================================================================
// Filters
// =============================================================================

interface FindProps {
  readonly findRef: Ref<HTMLInputElement>;
}

function FindField({ findRef }: FindProps): ReactElement {
  const model = useModel();
  const { query, regex } = useView();
  const { error } = useLogControls();
  return (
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
        onChange={(event) => {
          // The filter is the stream's: whoever types one wants to see it
          model.touchControl("find");
          model.set({ query: event.target.value, tab: "stream" });
        }}
      />
      <Word pill active={regex} pressed={regex} label="Take the text as a pattern" topic="find" onClick={() => model.set({ regex: !regex })}>
        .*
      </Word>
    </div>
  );
}

function LevelPresets(): ReactElement {
  const model = useModel();
  const { query, tab } = useView();
  const level = levelTermOf(query);
  return (
    <div className="dbg-presets" role="group" aria-label="Log level">
      {LEVEL_TERMS.map(([term, name]) => (
        <Word
          key={name}
          size="sm"
          pill
          active={level === term}
          pressed={level === term}
          topic="find"
          // Whoever reads what the levels do stays there
          onClick={() => model.set({ query: withLevelTerm(query, term), tab: tab === "help" ? "help" : "stream" })}
        >
          {name}
        </Word>
      ))}
    </div>
  );
}

/** Every tag seen so far; the text in the find field narrows the offer. Nothing where no event had one. */
function TagControls(): ReactElement | null {
  const model = useModel();
  const { query } = useView();
  const { tags } = useLogControls();
  const { activeTags, mode } = tags;
  // Stays while one is chosen, so that it can be let go
  if (tags.tags.length === 0 && activeTags.size === 0) return null;
  const isChosen = activeTags.size > 0;
  return (
    <>
      <div className="dbg-tag-bar">
        <Word
          size="sm"
          tone={isChosen ? "caution" : "led"}
          label={isChosen ? "Clr: let go of every tag" : "All: showing every tag"}
          hint={isChosen ? "Let go of every tag" : "No tag is chosen: every line shows"}
          topic="tags"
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
          topic="tags"
          onClick={() => tags.setMode(mode === "and" ? "or" : "and")}
        >
          {mode}
        </Word>
        <Word
          size="sm"
          tone="caution"
          label="Rst: list the tags of the log as it is now"
          hint="List the tags of the log as it is now"
          topic="tags"
          onClick={tags.refresh}
        >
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
            onClick={() => {
              model.touchControl("tags");
              tags.toggleTag(tag);
            }}
          >
            {tag}
          </button>
        ))}
      </div>
    </>
  );
}

// =============================================================================
// The bar above the log
// =============================================================================

interface TopBarProps extends ExpandAllProps, FindProps {
  readonly hasErrors: boolean;
}

/** The views as tabs, how the stream is shown, every row at once; then the filter, the settings and Help */
function TopBar({ hasErrors, findRef, ...expand }: TopBarProps): ReactElement {
  const model = useModel();
  const { tab, timeline, query, drawer } = useView();
  const { tags } = useLogControls();
  const [hasModes, modesLeaving] = usePresence(tab === "stream", false, MODES_MS);
  // Null: open while a level or a tag narrows the log
  const [wanted, setWanted] = useState<boolean | null>(null);
  const isOpen = wanted ?? (levelTermOf(query) !== "" || tags.activeTags.size > 0);
  const [hasFilters, filtersLeaving] = usePresence(isOpen, false, FOLD_MS);
  const view =(id: "stream" | "renders" | "errors", name: string, lamp?: "error" | "off"): ReactElement => (
    <Word active={tab === id} pressed={tab === id} endLamp={lamp} topic={id} onClick={() => model.set({ tab: id })}>
      {name}
    </Word>
  );
  return (
    <div className="dbg-fold">
      <div>
        <div className="dbg-views" role="group" aria-label="View">
          <div className="dbg-views-start">
            {view("stream", "Stream")}
            {view("renders", "Renders")}
            {view("errors", "Errors", hasErrors ? "error" : "off")}
            {/* Keeps its width without the two, so that Expand all never moves */}
            <div className="dbg-view-slot">
              {hasModes ? (
                <div className="dbg-view-modes" role="group" aria-label="Stream as" data-leaving={modesLeaving || undefined} inert={modesLeaving}>
                  <WordDivider />
                  <Word size="sm" pill active={!timeline} pressed={!timeline} topic="stream" onClick={() => model.set({ timeline: false })}>
                    List
                  </Word>
                  <Word size="sm" pill active={timeline} pressed={timeline} topic="timeline" onClick={() => model.set({ timeline: true })}>
                    Timeline
                  </Word>
                </div>
              ) : null}
            </div>
            <ExpandAll {...expand} />
          </div>
          <div className="dbg-views-end">
            <FindField findRef={findRef} />
            <Word
              size="sm"
              pill
              active={isOpen}
              pressed={isOpen}
              expanded={isOpen}
              hint="Levels and tags to narrow the log by"
              topic="find"
              onClick={() => setWanted(!isOpen)}
            >
              Filters
            </Word>
            <Word
              size="sm"
              active={drawer === "settings"}
              expanded={drawer === "settings"}
              hint="Info, size, theme, dock and the rest"
              onClick={() => model.set({ drawer: drawer === "settings" ? null : "settings" })}
            >
              Settings
            </Word>
            <Word size="sm" active={tab === "help"} pressed={tab === "help"} hint="What each control does" onClick={() => model.set({ tab: "help" })}>
              Help
            </Word>
          </div>
        </div>
        {hasFilters ? (
          <div className="dbg-fold dbg-fold-own" data-leaving={filtersLeaving || undefined} inert={filtersLeaving}>
            <div>
              <div className="dbg-filters" role="group" aria-label="Filters">
                <LevelPresets />
                <TagControls />
              </div>
            </div>
          </div>
        ) : null}
      </div>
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
        topic="depth"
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
      topic="highlight"
      onClick={() => {
        highlightRenders(!isOn);
        model.note(`Render highlight ${isOn ? "off" : "on"}`);
      }}
    >
      Highlight
    </Word>
  );
}

/** The narrow column of actions beside the log. Each says in the tray's readout what it does. */
function Rail(): ReactElement {
  const model = useModel();
  const { picking, depth, live, replay } = useView();
  // Pause, Mark and Health work on the app's log, which a trace file on screen keeps out of sight
  const isReplay = replay !== null;
  const { shown, events, isPaused, progression, pause, resume, copyNext, captureHealth } = useLogControls();
  return (
    <div className="dbg-rail">
      <div className="dbg-actions" role="group" aria-label="Log">
        <Depth />
        <Word
          {...SHARED}
          disabled={events.length === 0}
          progress={progression.progress}
          hint={progression.hoverText(events.length, depth)}
          topic="copy"
          onClick={copyNext}
        >
          Copy
        </Word>
        <Word
          {...SHARED}
          disabled={shown.events.length === 0}
          label="Copy for Agent"
          hint="Copy a Markdown brief (errors, renders, last lines) for a coding agent"
          topic="brief"
          onClick={() => void model.copy(agentSummary(shown.events, events), "a summary for the agent")}
        >
          Brief
        </Word>
        <Word
          {...SHARED}
          disabled={live.events.length === 0}
          hint="Save the whole log as a .debugsy.json file"
          topic="trace"
          onClick={() => model.note(`Saved ${downloadTrace(api.exportTrace())}`, { tone: "ok" })}
        >
          Trace
        </Word>
        <Word
          {...SHARED}
          tone={isPaused ? "warn" : undefined}
          disabled={isReplay}
          hint={isPaused ? "Go on with the live log" : "Hold the view still; logging goes on"}
          topic="pause"
          onClick={() => {
            if (!isPaused) {
              pause();
              return model.note("Log rendering paused", { tone: "warn" });
            }
            resume();
            model.note("Log rendering resumed", { tone: "ok" });
          }}
        >
          {isPaused ? "Resume" : "Pause"}
        </Word>
        <Word {...SHARED} disabled={isReplay} hint="Put a line into the log here" topic="mark" onClick={model.mark}>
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
              topic="pick"
              onClick={() => model.set({ picking: !picking })}
            >
              Pick
            </Word>
            <Highlight />
          </>
        ) : null}
        <Word
          {...SHARED}
          disabled={isReplay}
          hint="Log the page's memory, size and what debugsy holds"
          topic="health"
          onClick={captureHealth}
        >
          Health
        </Word>
      </div>
    </div>
  );
}

// =============================================================================
// Notices over the views
// =============================================================================

/** Says that what is below is a file, not the app's log, on every view, and is the way back */
function ReplayBanner(): ReactElement | null {
  const model = useModel();
  const { replay } = useView();
  const [last] = usePresence(replay, null, FOLD_MS);
  // One file after another changes the words in place; only the way out folds
  const held = replay ?? last;
  const leaving = replay === null;
  if (!held) return null;
  const count = held.trace.events.length;
  return (
    <div className="dbg-fold dbg-fold-own" data-leaving={leaving || undefined} inert={leaving}>
      <div>
        <Notice
          tone="info"
          className="dbg-replay"
          actions={
            <Word
              size="sm"
              tone="led"
              hint="Back to the app's own log"
              onClick={(event) => {
                // This word goes away: the panel keeps the focus, and with it its keys
                event.currentTarget.closest<HTMLElement>(".dbg-chassis")?.focus({ preventScroll: true });
                model.set({ replay: null, live: api.getSnapshot() });
              }}
            >
              Exit replay
            </Word>
          }
        >
          Viewing trace ({held.name}, {count} {count === 1 ? "event" : "events"})
        </Notice>
      </div>
    </div>
  );
}

/** The latest tick in which many components rendered together */
function FanoutNotice({ fanouts }: { readonly fanouts: readonly Fanout[] }): ReactElement | null {
  const last = fanouts[fanouts.length - 1];
  if (!last) return null;
  const { components, sharedKeys } = last;
  return (
    <Notice tone="warn" className="dbg-fanout">
      <b>Fan-out: {components.length} components in 1 tick</b>
      {sharedKeys.length > 0 ? ` · shared: ${sharedKeys.join(", ")}` : null} · {components.slice(0, 6).join(", ")}
      {components.length > 6 ? " …" : null}
      {fanouts.length > 1 ? ` (+${fanouts.length - 1} earlier)` : null}
    </Notice>
  );
}

// =============================================================================
// The body
// =============================================================================

const NONE: readonly never[] = [];

interface ContentProps {
  readonly points: number;
  /** The log's height or width now, and the most it may have */
  readonly size: number;
  readonly maxSize: number;
  readonly findRef: RefObject<HTMLInputElement | null>;
}

export function Content({ points, size, maxSize, findRef }: ContentProps): ReactElement {
  const { tab, drawer, agent, picked, replay } = useView();
  const { shown, events, scroll } = useLogControls();
  const hasErrors = useMemo(() => shown.events.some(isProblem), [shown]);
  const [drawn, drawerLeaving] = usePresence(drawer, null, DRAWER_MS);

  // Only the view on screen is worked out
  const renders = useMemo(() => (tab === "renders" ? renderGroups(shown.events) : NONE), [tab, shown]);
  const errors = useMemo(() => (tab === "errors" ? errorGroups(shown.events) : NONE), [tab, shown]);
  const fanouts = useMemo(() => (tab === "renders" ? fanoutsIn(shown.events) : NONE), [tab, shown]);
  const streamRows = useExpansion(useMemo(() => (tab === "stream" ? events.map(({ seq }) => seq) : NONE), [tab, events]), replay);
  const renderRows = useExpansion(useMemo(() => renders.slice(0, MAX_GROUPS).map(({ component }) => component), [renders]), replay);
  const errorRows = useExpansion(useMemo(() => errors.slice(0, MAX_GROUPS).map(({ key }) => key), [errors]), replay);
  const rowsOf: Readonly<Record<PanelTab, Pick<Expansion<never>, "isEmpty" | "isAllOpen" | "toggleAll"> | null>> = {
    stream: streamRows,
    renders: renderRows,
    errors: errorRows,
    help: null,
  };
  const rows = rowsOf[tab];
  const expand: ExpandAllProps = {
    isEmpty: rows?.isEmpty ?? true,
    isAllOpen: rows?.isAllOpen ?? false,
    onToggleAll: () => {
      // Whoever opens rows reads them, as by a click on one
      if (tab === "stream" && !rows?.isAllOpen) scroll.unpin();
      rows?.toggleAll();
    },
  };

  return (
    <>
      <div className="dbg-content">
        <main className="dbg-main">
          <TopBar {...expand} hasErrors={hasErrors} findRef={findRef} />
          <ReplayBanner />
          <FanoutNotice fanouts={fanouts} />
          {tab === "stream" ? (
            <StreamView onFind={() => findRef.current?.focus()} expanded={streamRows.expanded} onExpand={streamRows.onExpand} />
          ) : null}
          {tab === "renders" ? <RendersView groups={renders} expanded={renderRows.expanded} onExpand={renderRows.onExpand} /> : null}
          {tab === "errors" ? <ErrorsView groups={errors} expanded={errorRows.expanded} onExpand={errorRows.onExpand} /> : null}
          {tab === "help" ? <HelpView size={size} /> : null}
        </main>
        {drawn ? (
          <Drawer content={drawn} leaving={drawerLeaving} agent={agent} picked={picked}>
            {drawn === "settings" ? <SettingsSections points={points} size={size} maxSize={maxSize} /> : null}
          </Drawer>
        ) : null}
      </div>
      <Rail />
    </>
  );
}
