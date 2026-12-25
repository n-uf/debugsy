/** The full view: the bar over the log, the view on screen, the words beside it and the drawer. */
import { type ReactElement, type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { queryEvents } from "../../inspect/query";
import { usePresence } from "../../ui-react/hooks";
import { useCopyProgression } from "../../ui-react/log-hooks";
import { TabStrip } from "../../ui-react/shell";
import { captureHealth, copyBrief, copyEvents, mark, saveTrace, togglePause } from "../actions";
import { BUILT_INS } from "../built-ins";
import { CloseWord, OneOf, Segments, toneOf, Word, type WordProps } from "../controls";
import { DEPTH_SETTINGS, getDepthDescription, getDepthSegments } from "../depth";
import { counted, countLabel, evictedIn, queuedIn } from "../format";
import { useModel, useView } from "../hooks";
import { Part, safely } from "../part";
import { onIn, pointGroups } from "../points";
import { freeTextOf, LEVEL_TERMS, levelTermOf, withLevelTerm } from "../query-terms";
import { type Rows, RowsContext, useRowSets } from "../rows";
import { STREAM_CSS, StreamView } from "../stream-view";
import { type TagState, useDiscoveredTags, withTagsOf } from "../use-discovered-tags";
import { useLogState } from "../use-log";

/** As long as the drawer, the filters and the words of the stream take to leave */
const LEAVE_MS = 180;

/** Tabs of the bar itself. Every other plugin's are in the strip beside them, debugsy's own among them. */
const MAIN_TABS = [["stream", "Stream"], ["renders", "Renders"], ["errors", "Errors"]] as const;

// =============================================================================
// Filters
// =============================================================================

function FindField(): ReactElement {
  const model = useModel();
  const { query, regex, wantsFind } = useView();
  const { error } = useLogState();
  const field = useRef<HTMLInputElement>(null);
  // Set by `/`, which may have had to bring the field on screen first
  useEffect(() => {
    if (!wantsFind) return;
    field.current?.focus();
    model.set({ wantsFind: false });
  }, [model, wantsFind]);
  return (
    <div className="dbg-find">
      <input
        ref={field}
        className="dbg-field"
        type="text"
        data-dbg-query=""
        aria-label="Find in the log"
        aria-invalid={!!error}
        title="point:auth:*  level:warn,error  kind:render  tag:x  -tag:noise  text  /pattern/. Esc clears."
        placeholder="level: point: tag: /re/"
        autoComplete="off"
        spellCheck={false}
        value={query}
        // The filter is the stream's: whoever types one wants to see it
        onChange={(event) => model.set({ query: event.target.value, tab: "stream", lastControl: "find" })}
      />
      <Word pill on={regex} label="Take the text as a pattern" topic="find" onClick={() => model.set({ regex: !regex })}>
        .*
      </Word>
    </div>
  );
}

/** Every tag seen so far; the text in the find field narrows the offer. Nothing where no event had one. */
function TagControls(): ReactElement | null {
  const model = useModel();
  const { query, tags: state, replay, live } = useView();
  const update = useCallback(
    (change: (old: TagState) => Partial<TagState>): void => {
      const { tags: old } = model.get();
      model.set({ lastControl: "tags", tags: { ...old, ...change(old) } });
    },
    [model],
  );
  const { tags, activeTags, mode, toggleTag, setMode, clearTags, refresh, visibleTags } = useDiscoveredTags(
    replay?.trace.events ?? live.events,
    state,
    update,
  );
  // Stays while one is chosen, so that it can be let go
  if (!tags.length && !activeTags.size) return null;
  const says = (name: string, what: string): Pick<WordProps, "children" | "label" | "hint"> => ({ children: name, label: `${name}: ${what}`, hint: what });
  return (
    <>
      <div className="dbg-words">
        {activeTags.size > 0 ? (
          <Word tone="caution" {...says("Clr", "let go of every tag")} onClick={clearTags} />
        ) : (
          <Word tone="led" {...says("All", "showing every tag")} onClick={clearTags} />
        )}
        <Word
          tone={mode === "and" ? "led" : "warn"}
          swaps={3}
          {...says(mode.toUpperCase(), `a line needs ${mode === "and" ? "every" : "any"} chosen tag`)}
          onClick={() => setMode(mode === "and" ? "or" : "and")}
        />
        <Word tone="caution" {...says("Rst", "list the tags of the log as it is now")} onClick={refresh} />
      </div>
      <div className="dbg-tags" role="group" aria-label="Tags in the log">
        {visibleTags(freeTextOf(query)).map((tag) => (
          <button key={tag} type="button" className="dbg-tag" title={tag} aria-pressed={activeTags.has(tag)} onClick={() => toggleTag(tag)}>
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

/** The views as tabs, how the stream is shown, every row at once; then the filter, the settings and Help */
function TopBar({ rows: { isEmpty, isAllOpen, toggleAll } }: { readonly rows: Rows }): ReactElement {
  const model = useModel();
  const { tab, timeline, query, drawer, tags, plugins, live } = useView();
  const { shown } = useLogState();
  const hasErrors = useMemo(
    () => shown.events.some(({ kind, level }) => kind === "error" || (kind !== "render" && /warn|err/.test(toneOf(level) ?? ""))),
    [shown],
  );
  const more = useMemo(
    () =>
      plugins
        .flatMap(({ tabs = [] }) => tabs)
        .filter(({ id }) => !MAIN_TABS.some(([main]) => main === id))
        .sort((a, b) => (a.order ?? 100) - (b.order ?? 100)),
    [plugins],
  );
  const [hasModes, modesLeaving] = usePresence(tab === "stream", false, LEAVE_MS);
  // Null: open while a level or a tag narrows the log
  const [wanted, setWanted] = useState<boolean | null>(null);
  const level = levelTermOf(query);
  const isOpen = wanted ?? (!!level || tags.active.size > 0);
  const [hasFilters, filtersLeaving] = usePresence(isOpen, false, LEAVE_MS);
  return (
    <div className="dbg-top">
      <div className="dbg-views" role="group" aria-label="View">
        <div className="dbg-views-start dbg-words">
          {MAIN_TABS.map(([id, name]) => (
            <Word
              key={id}
              on={tab === id}
              topic={id}
              after={id === "errors" ? <span className="dbg-lamp" data-tone={hasErrors ? "err" : undefined} /> : null}
              onClick={() => model.set({ tab: id })}
            >
              {name}
            </Word>
          ))}
          {/* Keeps its width without the two, so that Expand all never moves */}
          <div className="dbg-view-slot">
            {hasModes ? (
              <div data-leaving={modesLeaving || undefined} inert={modesLeaving}>
                <OneOf
                  label="Stream as"
                  options={["List", "Timeline"]}
                  value={timeline ? "Timeline" : "List"}
                  topic="timeline"
                  onChoose={(name) => model.set({ timeline: name === "Timeline" })}
                />
              </div>
            ) : null}
          </div>
          <div className="dbg-view-all">
            <Word
              disabled={isEmpty}
              swaps={12}
              hint={`${isAllOpen ? "Close" : "Open"} every row of this view`}
              topic="expandAll"
              onClick={toggleAll}
            >
              {isAllOpen ? "Collapse all" : "Expand all"}
            </Word>
          </div>
        </div>
        <TabStrip
          label="More views"
          active={tab}
          tabs={more.map(({ id, label, badge }) => ({ id, label, ...(badge && { badge: safely(() => badge(live)) }) }))}
          onSelect={(id) => model.set({ tab: id })}
        />
        <div className="dbg-views-end dbg-words">
          <FindField />
          <Word pill on={isOpen} expanded={isOpen} hint="Levels and tags to narrow the log by" topic="find" onClick={() => setWanted(!isOpen)}>
            Filters
          </Word>
          <Word
            on={drawer === "settings"}
            expanded={drawer === "settings"}
            hint="Info, size, theme, dock and the rest"
            onClick={() => model.set({ drawer: drawer === "settings" ? null : "settings" })}
          >
            Settings
          </Word>
          <Word on={tab === "help"} hint="What each control does" onClick={() => model.set({ tab: "help" })}>
            Help
          </Word>
        </div>
      </div>
      {hasFilters ? (
        <div className="dbg-fold" data-leaving={filtersLeaving || undefined} inert={filtersLeaving}>
          <div>
            <div className="dbg-filters" role="group" aria-label="Filters">
              <OneOf
                label="Log level"
                options={LEVEL_TERMS}
                value={level}
                topic="find"
                // Whoever reads what the levels do stays there
                onChoose={(term) => model.set({ query: withLevelTerm(query, term), tab: tab === "help" ? tab : "stream" })}
              />
              <TagControls />
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

// =============================================================================
// The rail
// =============================================================================

/** One key that takes the newest events, then all of them */
function CopyWord(): ReactElement {
  const model = useModel();
  const { depth } = useView();
  const { events, shown } = useLogState();
  const { state, progress, hoverText, selectItems, advance, reset } = useCopyProgression<(typeof events)[number]>();
  return (
    <Word
      disabled={!events.length}
      after={<span className="dbg-fill" style={{ width: `${progress}%` }} />}
      hint={hoverText(events.length, `depth: ${depth}`)}
      topic="copy"
      onClick={() => {
        const selected = selectItems(events);
        // Everything is copied: this press only starts over
        if (!selected.length) return reset();
        void copyEvents(model, selected, shown).then((done) => {
          if (!done) return;
          const isAll = selected.length === events.length;
          advance();
          // The first press took everything there is: no second one is left
          if (isAll && !state) advance();
          const what = isAll ? `all ${counted(events.length, "log")}` : `the ${selected.length} newest of ${events.length}. Press again for all`;
          model.note(`Copied ${what}`, { tone: "ok", progress: isAll ? 100 : 50 });
        });
      }}
    >
      Copy
    </Word>
  );
}

/** The narrow column of actions beside the log. Each says in the tray's display what it does. */
function Rail(): ReactElement {
  const model = useModel();
  const { live, replay, depth } = useView();
  const log = useLogState();
  const { shown, isPaused } = log;
  // Pause, Mark and Health work on the app's log, which a trace file on screen keeps out of sight
  const isReplay = !!replay;
  // A click goes one step deeper, and after `all` back to `str`
  const next = DEPTH_SETTINGS[(DEPTH_SETTINGS.indexOf(depth) + 1) % DEPTH_SETTINGS.length]!;
  return (
    <div className="dbg-rail" role="group" aria-label="Log">
      <span className="dbg-label" aria-hidden="true">
        Depth
      </span>
      <Word
        className="dbg-depth"
        before={<Segments lit={getDepthSegments(depth)} />}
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
      <CopyWord />
      <Word
        disabled={!shown.events.length}
        label="Copy for Agent"
        hint="Copy a Markdown brief (errors, renders, last lines) for a coding agent"
        topic="brief"
        onClick={() => copyBrief(model, log)}
      >
        Brief
      </Word>
      <Word disabled={!live.events.length} hint="Save the whole log as a .debugsy.json file" topic="trace" onClick={() => saveTrace(model)}>
        Trace
      </Word>
      <Word
        tone={isPaused ? "warn" : undefined}
        disabled={isReplay}
        hint={isPaused ? "Go on with the live log" : "Hold the view still; logging goes on"}
        topic="pause"
        onClick={() => togglePause(model, log)}
      >
        {isPaused ? "Resume" : "Pause"}
      </Word>
      <Word disabled={isReplay} hint="Put a line into the log here" topic="mark" onClick={() => mark(model)}>
        Mark
      </Word>
      <Part of="react-tools" view="rail" />
      <Word disabled={isReplay} hint="Log the page's memory, size and what debugsy holds" topic="health" onClick={() => captureHealth(model, log)}>
        Health
      </Word>
      <Word label="Commands" hint="Everything the panel can do, by name (⌘K or Ctrl+K)" onClick={() => model.set({ palette: true })}>
        ⌘K
      </Word>
    </div>
  );
}

// =============================================================================
// The drawer, and the body
// =============================================================================

/** What each shows: the title, the plugin, and its view */
const DRAWERS = {
  agent: ["Agent", "agent", "details"],
  picked: ["Picked element", "react-tools", "picked"],
  settings: ["Settings", "settings-help", "settings"],
} as const;

function Drawer({ content, leaving }: { readonly content: keyof typeof DRAWERS; readonly leaving: boolean }): ReactElement {
  const model = useModel();
  const [title, plugin, view] = DRAWERS[content];
  return (
    <aside className="dbg-drawer" aria-label={title} data-leaving={leaving || undefined} inert={leaving}>
      <header className="dbg-drawer-head">
        <h2 className="dbg-label">{title}</h2>
        <CloseWord label="Close the drawer" onClick={() => model.set({ drawer: null })} />
      </header>
      <div className="dbg-page dbg-scroll">
        <Part of={plugin} view={view} />
      </div>
    </aside>
  );
}

function LogView(): ReactElement {
  const model = useModel();
  const { tab, drawer, replay, plugins, loaded, stale, tags, live } = useView();
  const { scroll } = useLogState();
  const [drawn, drawerLeaving] = usePresence(drawer, null, LEAVE_MS);
  const sets = useRowSets(tab, replay);
  const rows: Rows = {
    ...sets,
    toggleAll() {
      // Whoever opens rows reads them, as by a click on one
      if (tab === "stream" && !sets.isAllOpen) scroll.unpin();
      sets.toggleAll();
    },
  };

  // An app's plugins can only say which rows and copy formats they have once they are fetched
  const others = plugins.filter((plugin) => !BUILT_INS.includes(plugin)).map(({ id }) => id).join("\n");
  useEffect(() => {
    // One that fails says so on its tab, with a way to try again
    for (const id of others.split("\n")) if (id) model.load(id).catch(() => {});
    // `stale`: with another in the place of one of them, that one too
  }, [model, others, stale]);

  // Every tag seen while the log is on screen stays on offer, whether or not the filters show. Another log has others.
  const seen = replay?.trace.events ?? live.events;
  const before = tags.source === replay ? tags.known : null;
  const known = useMemo(() => withTagsOf(before ?? [], seen), [before, seen]);
  useLayoutEffect(() => {
    if (known !== before) model.set({ tags: { ...model.get().tags, known, source: replay } });
  }, [model, known, before, replay]);

  const plugin = tab === "help" ? "settings-help" : plugins.find(({ tabs }) => tabs?.some(({ id }) => id === tab))?.id;
  return (
    <div className="dbg-content">
      <main className="dbg-main">
        <TopBar rows={rows} />
        {/* Only for a trace file, and then it stays, to fold in its own time */}
        {replay || loaded.replay ? <Part of="replay" view="banner" /> : null}
        <div className="dbg-view" key={tab}>
          <RowsContext value={rows}>{plugin ? <Part of={plugin} view={tab} /> : <StreamView />}</RowsContext>
        </div>
      </main>
      {drawn ? <Drawer content={drawn} leaving={drawerLeaving} /> : null}
      <Rail />
    </div>
  );
}

/** In the tray's display while the log itself is on screen */
function Status(): ReactNode {
  const { live, replay } = useView();
  const { shown, events, isPaused, scroll } = useLogState();
  const points = useMemo(() => pointGroups(live).reduce((sum, group) => sum + onIn(group.points), 0), [live]);
  const queued = `${queuedIn(shown, live)} queued`;
  const evicted = replay ? 0 : evictedIn(shown);
  return [
    "debugsy",
    `${points} points`,
    `${countLabel(events.length, shown.events.length)} logs`,
    replay ? "replay" : isPaused ? `paused, ${queued}` : !scroll.isFollowing && `snapshot, ${queued}`,
    evicted > 0 && `${evicted} older evicted`,
    live.stopped && "logging is stopped",
  ]
    .filter(Boolean)
    .join(" · ");
}

export const views = { body: LogView, status: Status };

/** The whole query language, for the filter that the tray shares */
export const search = queryEvents;

export const css =
  STREAM_CSS +
  ".dbg-content{position:relative;display:flex;flex:1;min-width:0;min-height:0;overflow:hidden;container:dbg-content/inline-size}" +
  ".dbg-main,.dbg-view{position:relative;display:flex;flex-direction:column;flex:1;min-width:0;min-height:0}" +
  ".dbg-view{animation:dbg-in .18s}" +
  ".dbg-top{flex:none;z-index:1;background:var(--ui-bg);box-shadow:0 1px var(--ui-line)}" +
  ".dbg-views{display:flex;flex-wrap:wrap;gap:2px 10px;padding:2px 6px}" +
  ".dbg-views>*,.dbg-find,.dbg-find>.dbg-field{min-width:0}" +
  ".dbg-views>.dbg-tabs{flex:0 1 auto;flex-wrap:wrap;padding:0;box-shadow:none}" +
  ".dbg-views-end{flex:1 1 300px;justify-content:end}" +
  // As wide as the two words in it
  ".dbg-view-slot{width:calc(13ch + 30px);font:10.5px var(--mono);letter-spacing:.06em}" +
  ".dbg-view-slot>*{animation:dbg-in .18s}" +
  ".dbg-view-slot>[data-leaving]{animation:dbg-gone .18s forwards}" +
  ".dbg-find{display:flex;flex:1 1 130px;gap:4px;max-width:260px}" +
  ".dbg-find>.dbg-field{flex:1}" +
  "[aria-invalid=true]{box-shadow:inset 0 0 0 1px var(--ui-caution)}" +
  ".dbg-filters{display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px;padding:3px 6px}" +
  ".dbg-tags{display:flex;flex-wrap:wrap;flex:1 1 160px;gap:3px;max-height:36px;overflow:hidden auto;scrollbar-width:thin}" +
  // The words beside the log, in a column as wide in every state
  ".dbg-rail{z-index:3;display:flex;flex-direction:column;flex:none;align-items:center;gap:2px;width:88px;padding:6px 4px;overflow:hidden auto;scrollbar-width:none;background:var(--ui-bg);box-shadow:-1px 0 var(--ui-line)}" +
  ".dbg-rail>.dbg-word{width:100%;justify-content:center}" +
  ".dbg-fill{position:absolute;inset:auto auto 0 0;height:2px;background:var(--ui-accent);transition:width .3s}" +
  ".dbg-drawer{display:flex;flex-direction:column;flex:none;width:300px;background:var(--ui-raised);box-shadow:-1px 0 var(--ui-line);animation:dbg-draw .18s}" +
  ".dbg-drawer[data-leaving]{animation:dbg-undraw .18s forwards}" +
  "@keyframes dbg-draw{from{margin-right:-300px}}" +
  "@keyframes dbg-undraw{to{margin-right:-300px}}" +
  ".dbg-drawer-head{display:flex;align-items:center;justify-content:space-between;padding:2px 4px 2px 10px;box-shadow:0 1px var(--ui-line)}" +
  // Too narrow for both: the drawer lies over the log
  "@container dbg-content (width<860px){.dbg-drawer{position:absolute;z-index:2;inset:0 88px 0 auto;width:min(300px,100% - 88px)}}" +
  "@container dbg-content (width<560px){.dbg-views .dbg-word{padding:0 3px}}";
