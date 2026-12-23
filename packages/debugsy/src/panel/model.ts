/** The panel's state, outside React: the shortcut and the host change it too. One immutable view at a time. */
import { api } from "../core/global";
import type { DebugEvent, RuntimeSnapshot } from "../core/types";
import { type AgentStatus, agentIsIn, agentStatus, handToAgent } from "./agent-view";
import { copyText, type CopyFormat } from "./copy";
import { inspectElement, type PickedElement } from "./picker";
import type { DebugsyDock, DebugsyPanelProps, DebugsyTheme } from "./types";

export type PanelTab = "stream" | "renders" | "errors";
type FullDock = Exclude<DebugsyDock, "pill">;

export interface PanelView {
  readonly open: boolean;
  readonly dock: DebugsyDock;
  /** Where it goes when it unfolds */
  readonly fullDock: FullDock;
  readonly theme: DebugsyTheme;
  readonly tab: PanelTab;
  readonly timeline: boolean;
  readonly query: string;
  readonly regex: boolean;
  readonly live: RuntimeSnapshot;
  /** The log as it was when Pause was pressed */
  readonly frozen: RuntimeSnapshot | null;
  readonly agent: AgentStatus;
  readonly settings: boolean;
  readonly drawer: "agent" | "picked" | null;
  readonly picking: boolean;
  readonly picked: PickedElement | null;
  readonly copyFormat: CopyFormat;
  /** What just happened, for a few seconds */
  readonly note: string;
}

export interface PanelModel {
  get(): PanelView;
  subscribe(listener: () => void): () => void;
  set(patch: Partial<PanelView>): void;
  /** Shows the full panel, or hides it when it is what shows */
  toggle(): void;
  fold(): void;
  unfold(): void;
  setDock(dock: DebugsyDock): void;
  /** Closes the innermost thing that is open */
  escape(): void;
  togglePause(): void;
  clear(): void;
  mark(): void;
  note(text: string): void;
  copy(text: string, what: string): Promise<void>;
  pick(element: Element): void;
  toggleModule(id: string, on: boolean): void;
  /** Only this pattern on; the same one again puts back what was on before */
  solo(pattern: string): void;
  /** Reads the log and the agent's state now */
  refresh(): void;
  dispose(): void;
}

const NOTE_MS = 4000;

/** What shows: an agent that may look is never without its light */
export const placeOf = ({ open, dock, agent }: PanelView): DebugsyDock | "hidden" =>
  open ? dock : agentIsIn(agent) ? "pill" : "hidden";

export const shownLog = ({ live, frozen }: PanelView): RuntimeSnapshot => frozen ?? live;

export const queuedCount = ({ live, frozen }: PanelView): number => (frozen ? live.nextSeq - frozen.nextSeq : 0);

export const initialPlace = ({ defaultVisible, defaultDock = "bottom" }: DebugsyPanelProps): Pick<PanelView, "open" | "dock" | "fullDock"> => ({
  open: defaultVisible ?? defaultDock === "pill",
  dock: defaultDock,
  fullDock: defaultDock === "pill" ? "bottom" : defaultDock,
});

export function createModel(props: DebugsyPanelProps): PanelModel {
  const listeners = new Set<() => void>();
  let noteTimer: ReturnType<typeof setTimeout> | undefined;
  let waiting = false;
  let disposed = false;
  let soloed: { readonly pattern: string; readonly before: RuntimeSnapshot["activation"] } | null = null;
  let view: PanelView = {
    ...initialPlace(props),
    theme: props.theme ?? "dark",
    tab: "stream",
    timeline: false,
    query: "",
    regex: false,
    live: api.getSnapshot(),
    frozen: null,
    agent: agentStatus(),
    settings: false,
    drawer: null,
    picking: false,
    picked: null,
    copyFormat: "ndjson",
    note: "",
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
  const note = (text: string): void => {
    clearTimeout(noteTimer);
    set({ note: text });
    noteTimer = setTimeout(() => set({ note: "" }), NOTE_MS);
  };
  const unfold = (): void => set({ open: true, dock: view.fullDock });

  return {
    get: () => view,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    set,
    toggle: () => (view.open && view.dock !== "pill" ? set({ open: false, settings: false, picking: false }) : unfold()),
    fold: () => set({ open: true, dock: "pill", settings: false, picking: false }),
    unfold,
    setDock: (dock) => set({ open: true, dock, fullDock: dock === "pill" ? view.fullDock : dock }),
    escape() {
      if (view.picking) set({ picking: false });
      else if (view.settings) set({ settings: false });
      else if (view.drawer) set({ drawer: null });
      else set({ open: false });
    },
    togglePause: () => set({ frozen: view.frozen ? null : api.getSnapshot(), live: api.getSnapshot() }),
    clear() {
      api.clear();
      const live = api.getSnapshot();
      set({ live, frozen: view.frozen && live });
    },
    mark() {
      const { markId } = api.mark(`Mark ${new Date().toLocaleTimeString()}`);
      note(`Added ${markId}`);
    },
    note,
    async copy(text, what) {
      const done = await copyText(text);
      note(done ? `Copied ${what}` : "The browser didn't allow copying");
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
      clearTimeout(noteTimer);
      unsubscribe();
      listeners.clear();
    },
  };
}

export const eventsLabel = (events: readonly DebugEvent[]): string => `${events.length} ${events.length === 1 ? "event" : "events"}`;
