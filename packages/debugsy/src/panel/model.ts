/**
 * The panel's state, outside React: its keys and its host change it too. One immutable view at a time. What the shell
 * itself needs is here; what its parts do with it is in `./actions`, which comes with them.
 */
import type { BudgetSpec } from "../inspect/budgets";
import type { DepthSetting } from "../inspect/depth-prune";
import type { RuntimeSnapshot } from "../kernel/types";
import type { ShadowHost } from "../ui-dom/host";
import type { ReadoutControls } from "../ui-react/log-hooks";
import { type AgentStatus, agentStatus, ownAgentUi } from "./agent-view";
import { BUILT_INS } from "./built-ins";
import { readLog, watchLog } from "./log";
import type { PickedElement } from "./picker";
import { readPrefs } from "./prefs";
import { fetchPlugin, loadedPlugin, onRegister, registered } from "./registry";
import type { HelpTopicId } from "./topics";
import type {
  DebugsyExtraAction,
  DebugsyModuleNavStyle,
  DebugsyPanelEdge,
  DebugsyPanelMode,
  DebugsyPanelPlugin,
  DebugsyPanelProps,
  DebugsyTheme,
  LoadedPanelPlugin,
} from "./types";
import type { TagState } from "./use-discovered-tags";

/** A trace file the views show in place of the app's log */
export interface Replay {
  /** The file's */
  readonly name: string;
  readonly trace: RuntimeSnapshot;
}

export interface PanelView {
  readonly mode: DebugsyPanelMode;
  /** The log's height on `bottom` and `top`, before it is capped to the window's */
  readonly height: number;
  /** The log's width on `right` and `left`, before it is capped to the window's */
  readonly width: number;
  readonly theme: DebugsyTheme;
  readonly closesOutside: boolean;
  readonly extraActions: readonly DebugsyExtraAction[];
  readonly budgets?: BudgetSpec;
  /** Those registered, the props' and debugsy's own */
  readonly plugins: readonly DebugsyPanelPlugin[];
  /** What has been fetched of them so far, by `id` */
  readonly loaded: Readonly<Record<string, LoadedPanelPlugin>>;
  /** Another number for an `id` each time what was fetched for it counts no more: it is to be fetched again */
  readonly stale: Readonly<Record<string, number>>;
  /** `stream`, `help`, or the `id` of a plugin's tab */
  readonly tab: string;
  readonly timeline: boolean;
  readonly query: string;
  readonly regex: boolean;
  readonly tags: TagState;
  readonly live: RuntimeSnapshot;
  /** The log as it was when Pause was pressed */
  readonly frozen: RuntimeSnapshot | null;
  /** The app's log goes on unseen and untouched */
  readonly replay: Replay | null;
  readonly agent: AgentStatus;
  readonly drawer: "agent" | "picked" | "settings" | null;
  readonly palette: boolean;
  /** The find field takes the focus as soon as it is on screen */
  readonly wantsFind: boolean;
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
  /** `ndjson`, `json`, or the `id` of a plugin's formatter */
  readonly copyFormat: string;
  readonly depth: DepthSetting;
}

type Readout = Pick<ReadoutControls<unknown>, "hover" | "notify">;

export interface PanelModel {
  readonly host: ShadowHost;
  /** The tray's display, for as long as there is one. Returns the call that takes it off. */
  connect(readout: Readout): () => void;
  get(): PanelView;
  /** What the app says now */
  props(): DebugsyPanelProps;
  subscribe(listener: () => void): () => void;
  set(patch: Partial<Omit<PanelView, "mode">>): void;
  /** Asks for a mode: at once, or through `onModeChange` where the app holds the mode */
  setMode(mode: DebugsyPanelMode): void;
  /** Fetches a plugin. Its stylesheet is in force, and its rows and formats known, by the time this resolves. */
  load(id: string): Promise<LoadedPanelPlugin>;
  /** Takes over what the app's props say now. `afresh`: someone else asks, so the mode starts over too */
  follow(props: DebugsyPanelProps, afresh?: boolean): void;
  /** What just happened, for the tray's display */
  note: Readout["notify"];
  /** What the control under the pointer does; null when it's left */
  hover: Readout["hover"];
  /** Reads the log and the agent's state now */
  refresh(): void;
  dispose(): void;
}

const NONE: readonly never[] = [];

const startMode = ({ mode, defaultMode, defaultVisible, defaultDock }: DebugsyPanelProps): DebugsyPanelMode => {
  const isPill = defaultDock === "pill";
  // A pill alone has always been on screen
  return mode ?? defaultMode ?? (!(defaultVisible ?? isPill) ? "none" : isPill ? "tray" : "full");
};

/** What a prop sets for as long as the reader or a newer value doesn't change it */
const settingsOf = ({ theme = "dark", closeOnClickOutside = false, extraActions = NONE, budgets, plugins = NONE }: DebugsyPanelProps) => ({
  theme,
  closesOutside: closeOnClickOutside,
  extraActions,
  budgets,
  // One for each `id`. An app's can't take the place of debugsy's own, which the panel is built on
  plugins: [...new Map([...registered.values(), ...plugins, ...BUILT_INS].map((plugin) => [plugin.id, plugin])).values()],
});

export function createModel(first: DebugsyPanelProps, host: ShadowHost): PanelModel {
  const listeners = new Set<() => void>();
  const loads = new Map<string, Promise<LoadedPanelPlugin>>();
  let props = first;
  let readout: Readout | undefined;
  let waiting = false;
  let disposed = false;

  const prefs = readPrefs();
  let view: PanelView = {
    ...settingsOf(first),
    moduleNav: prefs.moduleNav ?? first.defaultModuleNav ?? "capsule",
    edge: prefs.edge ?? first.defaultEdge ?? (first.defaultDock === "right" ? "right" : "bottom"),
    mode: startMode(first),
    height: first.defaultHeight ?? 400,
    width: first.defaultWidth ?? 440,
    live: readLog(),
    agent: agentStatus(),
    loaded: {},
    stale: {},
    tab: "stream",
    query: "",
    tags: { known: NONE, active: new Set(), mode: "and", source: null },
    lastControl: "overview",
    copyFormat: "ndjson",
    depth: "all",
    openModule: null,
    frozen: null,
    replay: null,
    drawer: null,
    picked: null,
    timeline: false,
    regex: false,
    palette: false,
    wantsFind: false,
    advanced: false,
    picking: false,
  };

  const set = (patch: Partial<PanelView>): void => {
    if (disposed) return;
    view = { ...view, ...patch };
    for (const listener of [...listeners]) listener();
  };
  /** Its looks first */
  const take = (id: string, plugin: LoadedPanelPlugin): void => {
    if (plugin.css) host.addSheet(id, plugin.css);
    set({ loaded: { ...view.loaded, [id]: plugin } });
  };
  // Fetched for an earlier panel of this page
  for (const plugin of view.plugins) {
    const loaded = loadedPlugin(plugin);
    if (loaded) take(plugin.id, loaded);
  }

  /** `anew`: by `registerPanelPlugin`, and not by the app's props */
  const setPlugins = (anew?: boolean): void => {
    const { plugins } = settingsOf(props);
    const loaded = { ...view.loaded };
    let { stale } = view;
    for (const was of view.plugins) {
      const { id, load } = was;
      const is = plugins.find((plugin) => plugin.id === id);
      const known = registered.get(id);
      // The props' may be written inline, where each render makes every `load` anew: one of those is still the same plugin
      if (is && (is.load === load || !(anew || known === was || known === is))) continue;
      host.removeSheet(id);
      loads.delete(id);
      delete loaded[id];
      stale = { ...stale, [id]: (stale[id] ?? 0) + 1 };
    }
    const hasTab = (all: readonly DebugsyPanelPlugin[]): boolean => all.some(({ tabs }) => tabs?.some(({ id }) => id === view.tab));
    // Nothing is left to show on a tab that went away
    set({ plugins, loaded, stale, ...(hasTab(view.plugins) && !hasTab(plugins) && { tab: "stream" }) });
  };
  const refresh = (): void => {
    waiting = false;
    set({ live: readLog(), agent: agentStatus() });
  };
  // A busy app logs many times a frame, and the panel follows once
  const onChange = (): void => {
    if (waiting || disposed) return;
    waiting = true;
    if (document.hidden) setTimeout(refresh, 250);
    else requestAnimationFrame(refresh);
  };
  const stops = [watchLog(onChange), ownAgentUi(onChange), onRegister(() => setPlugins(true))];

  const show = (mode: DebugsyPanelMode): void => {
    if (mode === view.mode) return;
    const stays = view.mode !== "none" && mode !== "none";
    // A closed panel comes back with its modules closed
    set({ mode, ...(mode !== "full" && { picking: false }), ...(mode === "none" && { openModule: null, palette: false }) });
    if (stays) model.note(`Mode: ${mode === "full" ? "Full" : "Tray"}`);
  };

  const model: PanelModel = {
    host,
    get: () => view,
    props: () => props,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    set,
    setMode(mode) {
      if (mode === view.mode) return;
      if (props.mode === undefined) show(mode);
      props.onModeChange?.(mode);
    },
    load(id) {
      const known = loads.get(id);
      if (known) return known;
      const loading = fetchPlugin(view.plugins.find((plugin) => plugin.id === id)!);
      loads.set(id, loading);
      return loading.then(
        (plugin) => {
          // Not where it was taken out, or its place taken, in the meantime
          if (!disposed && loads.get(id) === loading) take(id, plugin);
          return plugin;
        },
        (error: unknown) => {
          // The request that is known by now may be that of another in its place
          if (loads.get(id) === loading) loads.delete(id);
          throw error;
        },
      );
    },
    follow(next, afresh) {
      const [was, is] = [settingsOf(props), settingsOf(next)];
      const hasOthers = next.plugins !== props.plugins;
      props = next;
      const changed = (["theme", "closesOutside", "extraActions", "budgets"] as const).filter((key) => was[key] !== is[key]);
      if (changed.length > 0) set(Object.fromEntries(changed.map((key) => [key, is[key]])));
      if (hasOthers) setPlugins();
      if (afresh || next.mode !== undefined) show(afresh ? startMode(next) : next.mode!);
    },
    connect(next) {
      readout = next;
      return () => {
        if (readout === next) readout = undefined;
      };
    },
    note: (text, options) => readout?.notify(text, options),
    hover: (text) => readout?.hover(text),
    refresh,
    dispose() {
      disposed = true;
      for (const stop of stops) stop();
    },
  };
  return model;
}
