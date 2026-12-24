/** The panel's state, outside React: the shortcut and the host change it too. One immutable view at a time. */
import { api } from "../core/global";
import type { DebugEvent, RuntimeSnapshot } from "../core/types";
import type { DepthSetting } from "../panel-ux/depth-prune";
import type { ReadoutControls } from "../panel-ux/use-readout";
import { type AgentStatus, agentStatus, handToAgent } from "./agent-view";
import { copyText, type CopyFormat } from "./copy";
import { inspectElement, type PickedElement } from "./picker";
import { readPrefs, writePrefs } from "./prefs";
import type { Replay } from "./replay";
import { DEFAULT_SHORTCUT } from "./shortcuts";
import type { HelpTopicId } from "./topics";
import type {
  DebugsyExtraAction,
  DebugsyModuleNavStyle,
  DebugsyPanelEdge,
  DebugsyPanelMode,
  DebugsyPanelProps,
  DebugsyTheme,
  ShortcutSpec,
} from "./types";

export type PanelTab = "stream" | "renders" | "errors" | "help";

export const DEFAULT_HEIGHT = 400;
export const DEFAULT_WIDTH = 440;

/** On `right` and `left`, where the tray is a vertical rail and the log has a width */
export const isVertical = (edge: DebugsyPanelEdge): boolean => edge === "right" || edge === "left";

export interface PanelView {
  readonly mode: DebugsyPanelMode;
  /** The log's height on `bottom` and `top`, before it is capped to the window's */
  readonly height: number;
  /** The log's width on `right` and `left`, before it is capped to the window's */
  readonly width: number;
  readonly theme: DebugsyTheme;
  readonly closesOutside: boolean;
  readonly shortcut: ShortcutSpec | false;
  readonly extraActions: readonly DebugsyExtraAction[];
  readonly tab: PanelTab;
  readonly timeline: boolean;
  readonly query: string;
  readonly regex: boolean;
  readonly live: RuntimeSnapshot;
  /** The log as it was when Pause was pressed */
  readonly frozen: RuntimeSnapshot | null;
  /** A trace file the views show in place of the app's log, which goes on unseen and untouched */
  readonly replay: Replay | null;
  readonly agent: AgentStatus;
  readonly drawer: "agent" | "picked" | "settings" | null;
  readonly moduleNav: DebugsyModuleNavStyle;
  readonly edge: DebugsyPanelEdge;
  /** The module whose points are open in the tray */
  readonly openModule: string | null;
  /** The control last used, which the Help view tells of */
  readonly lastControl: HelpTopicId;
  /** The strip of dependency settings above the tray */
  readonly advanced: boolean;
  readonly picking: boolean;
  readonly picked: PickedElement | null;
  readonly copyFormat: CopyFormat;
  readonly depth: DepthSetting;
}

type Readout = Pick<ReadoutControls, "hover" | "notify">;

export interface PanelModel {
  get(): PanelView;
  subscribe(listener: () => void): () => void;
  set(patch: Partial<Omit<PanelView, "mode">>): void;
  /** Asks for a mode: at once, or through `onModeChange` where the app holds the mode */
  setMode(mode: DebugsyPanelMode): void;
  setTheme(theme: DebugsyTheme): void;
  setModuleNav(style: DebugsyModuleNavStyle): void;
  setEdge(edge: DebugsyPanelEdge): void;
  /** Opens a module's points, or closes them where they are open */
  toggleOpen(module: string): void;
  /** The Help view tells of this control from now on */
  touchControl(id: HelpTopicId): void;
  /** Opens the agent's details, in the full panel, or closes them where they show */
  toggleAgentDetails(): void;
  /** none, tray, full, tray, … */
  cycle(): void;
  /** Takes over what the app's props say now. `afresh`: someone else asks, so the mode starts over too */
  follow(props: DebugsyPanelProps, afresh?: boolean): void;
  /** Closes the innermost thing that is open. In the find field that is its text. */
  escape(inFind: boolean): void;
  mark(): void;
  /** What just happened, for the tray's readout */
  note: ReadoutControls["notify"];
  /** What the control under the pointer does; null when it's left */
  readonly hover: ReadoutControls["hover"];
  /** The tray's readout, while there is one. Returns the call that takes it off. */
  connectReadout(readout: Readout): () => void;
  /** Whether the browser let it. Says so in the readout, unless `what` is null. */
  copy(text: string, what: string | null): Promise<boolean>;
  pick(element: Element): void;
  toggleModule(pattern: string, on: boolean): void;
  /** Only this pattern on; the same one again puts back what was on before */
  solo(pattern: string): void;
  /** Reads the log and the agent's state now */
  refresh(): void;
  dispose(): void;
}

const MODE_NAMES: Readonly<Record<DebugsyPanelMode, string>> = { full: "Full", tray: "Tray", none: "None" };

const NO_ACTIONS: readonly DebugsyExtraAction[] = [];

const startMode = ({ mode, defaultMode, defaultVisible, defaultDock }: DebugsyPanelProps): DebugsyPanelMode => {
  if (mode !== undefined) return mode;
  if (defaultMode !== undefined) return defaultMode;
  // A pill alone has always been on screen
  const visible = defaultVisible ?? defaultDock === "pill";
  return !visible ? "none" : defaultDock === "pill" ? "tray" : "full";
};

export function createModel(first: DebugsyPanelProps): PanelModel {
  const listeners = new Set<() => void>();
  let props = first;
  let readout: Readout | null = null;
  let waiting = false;
  let disposed = false;
  let soloed: { readonly pattern: string; readonly before: RuntimeSnapshot["activation"] } | null = null;
  const prefs = readPrefs();
  let view: PanelView = {
    moduleNav: prefs.moduleNav ?? first.defaultModuleNav ?? "capsule",
    edge: prefs.edge ?? first.defaultEdge ?? (first.defaultDock === "right" ? "right" : "bottom"),
    openModule: null,
    lastControl: "overview",
    mode: startMode(first),
    height: first.defaultHeight ?? DEFAULT_HEIGHT,
    width: first.defaultWidth ?? DEFAULT_WIDTH,
    theme: first.theme ?? "dark",
    closesOutside: first.closeOnClickOutside ?? false,
    shortcut: first.shortcut ?? DEFAULT_SHORTCUT,
    extraActions: first.extraActions ?? NO_ACTIONS,
    tab: "stream",
    timeline: false,
    query: "",
    regex: false,
    live: api.getSnapshot(),
    frozen: null,
    replay: null,
    agent: agentStatus(),
    drawer: null,
    advanced: false,
    picking: false,
    picked: null,
    copyFormat: "ndjson",
    depth: "all",
  };

  const set = (patch: Partial<PanelView>): void => {
    if (disposed) return;
    view = { ...view, ...patch };
    for (const listener of [...listeners]) listener();
  };
  const refresh = (): void => {
    waiting = false;
    set({ live: api.getSnapshot(), agent: agentStatus() });
  };
  // A busy app logs many times a frame, and the panel follows once
  const unsubscribe = api.subscribe(() => {
    if (waiting || disposed) return;
    waiting = true;
    if (document.hidden) setTimeout(refresh, 250);
    else requestAnimationFrame(refresh);
  });
  const note: PanelModel["note"] = (text, options) => readout?.notify(text, options);
  const show = (mode: DebugsyPanelMode): void => {
    if (mode === view.mode) return;
    const stays = view.mode !== "none" && mode !== "none";
    // A closed panel comes back with its modules closed
    set({ mode, ...(mode !== "full" && { picking: false }), ...(mode === "none" && { openModule: null }) });
    if (stays) note(`Mode: ${MODE_NAMES[mode]}`);
  };
  const setMode = (mode: DebugsyPanelMode): void => {
    if (mode === view.mode) return;
    if (props.mode === undefined) show(mode);
    props.onModeChange?.(mode);
  };

  return {
    get: () => view,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    set,
    setMode,
    setTheme(theme) {
      if (theme === view.theme) return;
      set({ theme });
      props.onThemeChange?.(theme);
    },
    setModuleNav(moduleNav) {
      writePrefs({ moduleNav });
      set({ moduleNav, openModule: null });
    },
    setEdge(edge) {
      writePrefs({ edge });
      // A module's pane stands beside its word, which moves to another edge
      set({ edge, openModule: null });
    },
    toggleOpen: (module) => set({ openModule: view.openModule === module ? null : module }),
    touchControl(lastControl) {
      if (lastControl !== view.lastControl) set({ lastControl });
    },
    toggleAgentDetails() {
      if (view.drawer === "agent" && view.mode === "full") return set({ drawer: null });
      set({ drawer: "agent" });
      setMode("full");
    },
    cycle: () => setMode(view.mode === "tray" ? "full" : "tray"),
    follow(next, afresh = false) {
      const before = props;
      props = next;
      const patch: Partial<PanelView> = {
        ...(next.theme !== before.theme && { theme: next.theme ?? "dark" }),
        ...(next.closeOnClickOutside !== before.closeOnClickOutside && { closesOutside: next.closeOnClickOutside ?? false }),
        ...(next.shortcut !== before.shortcut && { shortcut: next.shortcut ?? DEFAULT_SHORTCUT }),
        ...(next.extraActions !== before.extraActions && { extraActions: next.extraActions ?? NO_ACTIONS }),
      };
      if (Object.keys(patch).length > 0) set(patch);
      if (afresh) show(startMode(next));
      else if (next.mode !== undefined) show(next.mode);
    },
    escape(inFind) {
      if (view.picking) set({ picking: false });
      else if (inFind && view.query) set({ query: "" });
      else if (view.openModule !== null) set({ openModule: null });
      // The dependency settings float over the log beside a rail, so they go before what is under them
      else if (view.advanced) set({ advanced: false });
      else if (view.drawer && view.mode === "full") set({ drawer: null });
      else setMode("none");
    },
    mark() {
      const before = api.getSnapshot().nextSeq;
      const { markId } = api.mark(`Mark ${new Date().toLocaleTimeString()}`);
      if (api.getSnapshot().nextSeq === before) return note("Nothing logged: logging is stopped", { tone: "warn" });
      note(`Added ${markId}`, { tone: "ok" });
    },
    note,
    hover: (text) => readout?.hover(text),
    connectReadout(next) {
      readout = next;
      return () => {
        if (readout === next) readout = null;
      };
    },
    async copy(text, what) {
      const done = await copyText(text);
      if (!done) note("The browser didn't allow copying", { tone: "warn" });
      else if (what !== null) note(`Copied ${what}`, { tone: "ok" });
      return done;
    },
    pick(element) {
      set({ picking: false, picked: inspectElement(element), drawer: "picked" });
      handToAgent(element);
    },
    toggleModule(pattern, on) {
      soloed = null;
      if (on) api.enable(pattern);
      else api.disable(pattern);
      refresh();
    },
    solo(pattern) {
      const { activation } = api.getSnapshot();
      const before = soloed?.before ?? activation;
      const again = soloed?.pattern === pattern;
      api.disable("*");
      if (again) {
        if (before.mode === "all") api.enable("*");
        before.patterns.forEach(api.enable);
        before.excluded.forEach(api.disable);
      } else api.enable(pattern);
      soloed = again ? null : { pattern, before };
      note(again ? "Back to the points from before" : `Only ${pattern} is on`);
      refresh();
    },
    refresh,
    dispose() {
      disposed = true;
      unsubscribe();
      listeners.clear();
    },
  };
}

export const eventsLabel = (events: readonly DebugEvent[]): string => `${events.length} ${events.length === 1 ? "event" : "events"}`;
