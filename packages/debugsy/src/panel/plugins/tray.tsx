/**
 * All of the panel that shows at once: the tray along the edge it is docked to, and the place for the full log that
 * slides out from behind it. The kit's shell docks, sizes and animates it; here is what goes in, and the keys and files
 * the panel takes.
 */
import { type DragEvent, type KeyboardEvent, type ReactElement, type ReactNode, useEffect, useRef } from "react";
import type { DebugEvent } from "../../kernel/types";
import { isEditable, PALETTE_SHORTCUT } from "../../ui-dom/shortcuts";
import { useEscape, useShortcut } from "../../ui-react/hooks";
import { type ReadoutTone, useReadout } from "../../ui-react/log-hooks";
import { DevtoolsShell, TrayBar } from "../../ui-react/shell";
import { agentIsIn } from "../agent-view";
import { Lamp, type LampState, toneOf, Word } from "../controls";
import { timeOf } from "../format";
import { useModel, useView } from "../hooks";
import { later } from "../later";
import { ModuleNav, NAV_CSS, OpenModule } from "../module-nav";
import { Part, safely } from "../part";
import { isVertical } from "../points";
import { AGENT_STATES, AgentLight, KillWord } from "../shell";
import { LogContext, useLog, useLogState, usePluginContext } from "../use-log";

const NEVER: readonly DebugEvent[] = [];

interface LineProps {
  readonly text: ReactNode;
  readonly lamp?: LampState;
  readonly tone?: ReadoutTone;
  readonly progress?: number;
  /** The live region reads it out already */
  readonly isSaid?: boolean;
}

const Line = ({ text, lamp, tone, progress, isSaid }: LineProps): ReactElement => (
  <div className="dbg-readout-single" data-tone={tone}>
    <div className="dbg-readout-row">
      {lamp ? <Lamp state={lamp} /> : null}
      <span className="dbg-readout-msg dbg-cut" aria-hidden={isSaid}>
        {text}
      </span>
    </div>
    {progress === undefined ? null : (
      <span className="dbg-meter" role="progressbar" aria-label="Copied" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
        <i style={{ width: `${progress}%` }} />
      </span>
    )}
  </div>
);

/** What the word under the pointer does, else what just happened, else a filter that failed, else the log itself */
function Screen(): ReactElement {
  const model = useModel();
  const { picking, live, mode } = useView();
  const { liveEvents, error } = useLogState();
  const isFull = mode === "full";
  // With the log itself on screen its counts say more than its newest lines
  const { readout, hover, notify } = useReadout(isFull ? NEVER : liveEvents);
  useEffect(() => model.connect({ hover, notify }), [model, hover, notify]);

  const notice = readout.kind === "notice" ? readout : null;
  const said = picking ? "Click an element on the page. Esc cancels." : notice?.text;
  let line: ReactElement | null = null;
  if (picking) line = <Line key="pick" text={said} lamp="busy" isSaid />;
  else if (readout.kind === "hover") line = <Line key={readout.text} text={readout.text} lamp="off" />;
  else if (notice) {
    const { tone, progress } = notice;
    // Keyed by its tone alone, so that the meter of a copy grows on and doesn't start over
    line = <Line key={tone} text={said} lamp={tone === "warn" || tone === "caution" ? tone : "led"} tone={tone} progress={progress} isSaid />;
  } else if (error) line = <Line key="error" text={error} lamp="caution" tone="caution" />;
  else if (isFull) line = <Line key="status" text={<Part of="log" view="status" />} />;

  return (
    <div className="dbg-readout-screen">
      <span className="dbg-hidden" role="status">
        {said}
      </span>
      {line ??
        (liveEvents.length === 0 ? (
          <span className="dbg-readout-empty dbg-cut dbg-faint">
            {live.events.length > 0 ? "No logs match the filters" : "Enable debug points and interact with the page"}
          </span>
        ) : (
          (readout.kind === "live" ? readout.items : NEVER).map(({ seq, level, ts, point, message }) => (
            <div key={seq} className="dbg-readout-row" data-tone={toneOf(level)}>
              <span className="dbg-readout-time dbg-faint">{timeOf(ts)}</span>
              <span className="dbg-point dbg-cut">{point}</span>
              <span className="dbg-readout-msg dbg-cut">{message}</span>
            </div>
          ))
        ))}
    </div>
  );
}

function AgentWords(): ReactElement | null {
  const model = useModel();
  const { agent, drawer, mode } = useView();
  if (agent.state === "off") return null;
  const isOpen = drawer === "agent" && mode === "full";
  return (
    <div className="dbg-set">
      {/* The light stays a status of its own, under a key that covers it */}
      <span className="dbg-agent-slot">
        <AgentLight agent={agent} />
        <button
          type="button"
          aria-label="Show agent details"
          aria-expanded={isOpen}
          title={AGENT_STATES[agent.state]}
          onClick={() => {
            model.set({ lastControl: "agentDrawer", drawer: isOpen ? null : "agent" });
            if (!isOpen) model.setMode("full");
          }}
        />
      </span>
      {agentIsIn(agent) ? <KillWord /> : null}
    </div>
  );
}

/** Each set is columns of its own, so that the words to the right stay where they are when one comes or goes */
function Actions(): ReactElement {
  const model = useModel();
  const ctx = usePluginContext();
  const { mode, extraActions, plugins, live, budgets } = useView();
  const { liveEvents, isFiltered, confirming, clear, clearFilters } = useLogState();
  const expand = useRef<HTMLButtonElement>(null);
  const isFull = mode === "full";
  const more = [
    ...extraActions,
    ...plugins.flatMap(({ id, trayActions = [] }) =>
      trayActions.map(({ active, onClick, ...action }) => ({
        ...action,
        id: `${id}/${action.id}`,
        // One that throws is still a switch, and off
        active: active && !!safely(() => active(ctx)),
        onClick: () => onClick(ctx),
      })),
    ),
  ];
  return (
    <>
      {process.env.NODE_ENV === "production" ? null : <AgentWords />}
      {budgets ? <Part of="diff-budgets" view="badge" /> : null}
      {more.length > 0 ? (
        <div className="dbg-set" role="group" aria-label="More">
          {more.map(({ id, label, title, active, tone, onClick }) => (
            <Word key={id} tone={tone} on={active} hint={title} onClick={() => onClick()}>
              {label}
            </Word>
          ))}
        </div>
      ) : null}
      {!isFull && isFiltered && live.events.length > 0 && !liveEvents.length ? (
        // In the rail it goes first, where its coming moves none of the other words
        <div className="dbg-set dbg-unfilter">
          <Word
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
      <div className="dbg-set">
        <Word
          ref={expand}
          tone="led"
          swaps={7}
          hint={isFull ? "Fold to the tray" : "Open the full log"}
          topic="mode"
          onClick={() => model.setMode(isFull ? "tray" : "full")}
        >
          {isFull ? "Compact" : "Expand"}
        </Word>
        <Word
          tone={confirming ? "warn" : undefined}
          swaps={7}
          hint={confirming ? "Drop the snapshot and follow the log" : "Empty the log"}
          topic="clear"
          onClick={clear}
        >
          {confirming ? "Clear 2" : "Clear"}
        </Word>
        <Word tone="caution" hint="Close the panel" topic="mode" onClick={() => model.setMode("none")}>
          Close
        </Word>
      </div>
    </>
  );
}

function Frame(): ReactElement {
  const model = useModel();
  const { host, set, setMode, get } = model;
  const { mode, edge, picking, closesOutside, height, width, palette, loaded } = useView();
  const log = useLog();
  const isOpen = mode !== "none";
  const vertical = isVertical(edge);
  // Over the shell's own, which closes the panel, and under what floats: the innermost thing that is open goes first.
  // In the find field that is its text.
  useEscape(
    host,
    () => {
      const { picking, query, openModule, advanced, drawer, mode } = get();
      if (picking) set({ picking: false });
      else if (query && host.shadowRoot.activeElement?.matches("[data-dbg-query]")) set({ query: "" });
      else if (openModule) set({ openModule: null });
      else if (advanced) set({ advanced: false });
      else if (drawer && mode === "full") set({ drawer: null });
      else setMode("none");
    },
    isOpen,
  );
  useShortcut(host, isOpen && PALETTE_SHORTCUT, () => set({ palette: !palette }));

  return (
    <LogContext value={log}>
      <DevtoolsShell
        host={host}
        label="debugsy"
        mode={mode}
        edge={edge}
        size={vertical ? width : height}
        closesOutside={closesOutside && !picking}
        onModeChange={setMode}
        onSizeChange={(size) => set({ lastControl: "height", [vertical ? "width" : "height"]: size })}
        rootProps={{
          className: "dbg-chassis",
          "data-dock": mode === "full" ? edge : "tray",
          onKeyDown(event: KeyboardEvent) {
            if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey || isEditable(event.target)) return;
            event.preventDefault();
            // The field may have to come on screen first, and takes the focus as it does
            set({ tab: "stream", wantsFind: true });
            setMode("full");
          },
          // A trace file dropped on the panel is read here. It goes no further, so the app's own drop takes none of it.
          onDragOver(event: DragEvent) {
            if (!event.dataTransfer.types.includes("Files")) return;
            event.preventDefault();
            event.stopPropagation();
          },
          onDrop(event: DragEvent) {
            const [file] = event.dataTransfer.files;
            if (!file) return;
            event.preventDefault();
            event.stopPropagation();
            later(model, () => import("./replay"), ({ importTrace }) => importTrace(model, file));
          },
        }}
        tray={
          <>
            {/* What opens above the row, or floats beside it */}
            <Part of="react-tools" view="settings" />
            <OpenModule />
            <TrayBar
              lead={
                <>
                  <ModuleNav />
                  <Part of="react-tools" view="deps" />
                </>
              }
              actions={<Actions />}
            >
              <Screen />
            </TrayBar>
          </>
        }
      >
        <Part of="log" view="body" />
      </DevtoolsShell>
      {/* It stays once it was there, to close in its own time */}
      {isOpen && (palette || loaded.palette) ? <Part of="palette" view="palette" /> : null}
    </LogContext>
  );
}

export const views = { frame: Frame };

/**
 * What the panel adds to the kit's stylesheet, for all of its parts: none shows before this one. Colours are the kit's
 * `--ui-*`, `--tone` is what `data-tone` picks, and a control is as large in every state.
 */
export const css =
  // A stack of its own: no bar or rail in it may lie over the palette or a popover
  ".dbg-shell{isolation:isolate;font-variant-numeric:tabular-nums}" +
  "ul,ol{list-style:none}" +
  ".dbg-hidden{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}" +
  ".dbg-faint,.dbg-facts dt{color:var(--ui-dim)}" +
  ".dbg-cut,.dbg-word-label,.dbg-facts dt{min-width:0;overflow:hidden;text-align:left;text-overflow:ellipsis;white-space:nowrap}" +
  "@keyframes dbg-in{from{opacity:0}}" +
  "@keyframes dbg-gone{to{opacity:0}}" +
  // Words. A lamp or an outline says that one is on, and no LED as well
  ".dbg-word[data-plain]::after{content:none}" +
  ".dbg-word[data-pill][data-active]{color:var(--ui-caution);box-shadow:inset 0 0 0 1px}" +
  ".dbg-words{display:flex;flex-wrap:wrap;align-items:center;gap:2px}" +
  ".dbg-set{display:grid;grid:22px 22px/auto-flow;gap:2px;align-content:center;animation:dbg-in .18s}" +
  ".dbg-lamp[data-state=partial]{background:linear-gradient(90deg,var(--tone) 50%,var(--ui-off) 0)}" +
  ".dbg-lamp[data-state=busy]{animation:dbg-busy 1.4s infinite}" +
  "@keyframes dbg-busy{50%{opacity:.35}}" +
  ".dbg-segs{display:flex;gap:2px}" +
  ".dbg-segs>i{width:4px;height:7px;background:var(--ui-off);transition:.12s}" +
  ".dbg-segs>i[data-on]{background:var(--ui-accent)}" +
  ".dbg-failed{padding:0 6px;font:11px/22px var(--mono);color:var(--ui-caution)}" +
  // Pieces
  ".dbg-label{font:500 10.5px/1.3 var(--mono);letter-spacing:.06em;text-transform:uppercase;color:var(--ui-dim)}" +
  ".dbg-block,.dbg-details,.dbg-page{display:flex;flex-direction:column;gap:3px;min-width:0}" +
  ".dbg-details,.dbg-page{gap:8px}" +
  ".dbg-box{padding:6px 10px;border-radius:2px;background:var(--ui-canvas);box-shadow:inset 0 0 0 1px var(--ui-line);animation:dbg-in .18s}" +
  ".dbg-full{white-space:pre-wrap;overflow-wrap:anywhere}" +
  ".dbg-page{flex:1;min-height:0;padding:10px;font:11px/1.5 var(--mono)}" +
  ".dbg-empty{margin:auto;padding:20px;max-width:520px;text-align:center;font:11px/1.6 var(--mono);color:var(--ui-dim)}" +
  ".dbg-tag{flex:none;height:15px;padding:0 4px;border-radius:2px;font:10px/15px var(--mono);color:var(--ui-dim);background:var(--ui-canvas);box-shadow:inset 0 0 0 1px var(--ui-line)}" +
  "button.dbg-tag{cursor:pointer;transition:.12s}" +
  "button.dbg-tag:is(:hover,[aria-pressed=true]){color:var(--ui-accent);box-shadow:inset 0 0 0 1px}" +
  ".dbg-point{flex:none;color:var(--ui-accent)}" +
  ".dbg-facts>div{display:flex;justify-content:space-between;gap:12px;padding:2px 0;border-bottom:1px solid var(--ui-line)}" +
  ".dbg-facts dd{overflow-wrap:anywhere;text-align:right}" +
  ".dbg-notice{display:flex;align-items:center;gap:8px;flex:none;width:100%;min-height:28px;padding:3px 12px;font:11px/1.4 var(--mono);text-align:left;background:var(--ui-canvas);box-shadow:inset 3px 0 var(--tone),0 1px var(--ui-line);animation:dbg-drop .18s}" +
  "button.dbg-notice{cursor:pointer}" +
  ".dbg-notice-body{flex:1;min-width:0;overflow-wrap:anywhere}" +
  "@keyframes dbg-drop{from{opacity:0;translate:0 -6px}}" +
  // Unfolds and folds, whatever its height
  ".dbg-fold{display:grid;grid-template-rows:1fr;flex:none;box-shadow:0 1px var(--ui-line);animation:dbg-unfold .18s}" +
  ".dbg-fold>div{min-width:0;min-height:0;overflow:hidden auto;scrollbar-width:thin}" +
  ".dbg-fold[data-leaving]{animation:dbg-fold .18s forwards}" +
  "@keyframes dbg-unfold{from{grid-template-rows:0fr}}" +
  "@keyframes dbg-fold{to{grid-template-rows:0fr}}" +
  // The tray. At the top what opens beside it unfolds below, and the row itself stays at the window's edge
  "[data-edge=top]>.dbg-control{display:flex;flex-direction:column-reverse}" +
  ".dbg-actions{display:flex}" +
  "[data-axis=x] .dbg-actions{justify-content:end;flex:1 0 auto}" +
  "[data-axis=x] .dbg-set{display:flex;flex-direction:column}" +
  "[data-axis=x] .dbg-unfilter{order:-1}" +
  ".dbg-agent-slot{position:relative}" +
  ".dbg-agent-slot>button{position:absolute;inset:0;cursor:pointer}" +
  // The key covers the word, which would otherwise hear of no pointer
  ".dbg-agent-slot:has(>button:hover)>.dbg-word{color:var(--ui-fg);background:var(--ui-hover)}" +
  "[data-agent=killed]{text-decoration:line-through}" +
  ".dbg-readout-row{display:flex;align-items:center;gap:8px;animation:dbg-in .18s}" +
  ".dbg-readout-row+.dbg-readout-row{border-top:1px solid var(--ui-line)}" +
  ".dbg-readout-row>.dbg-point{max-width:40%}" +
  "[data-tone] .dbg-readout-msg{color:var(--tone,inherit)}" +
  ".dbg-meter{display:block;height:3px;background:var(--ui-line)}" +
  ".dbg-meter>i{display:block;height:100%;background:var(--tone,var(--ui-accent));transition:width .3s}" +
  // In the rail there is height and no width
  "[data-axis=x] .dbg-readout-row{display:block;line-height:15px}" +
  "[data-axis=x] .dbg-readout-time{display:none}" +
  "[data-axis=x] :is(.dbg-point,.dbg-readout-msg){display:block;max-width:none}" +
  "[data-axis=x] :is(.dbg-readout-single .dbg-cut,.dbg-readout-empty){display:block;max-height:90px;line-height:15px;white-space:normal}" +
  NAV_CSS;
