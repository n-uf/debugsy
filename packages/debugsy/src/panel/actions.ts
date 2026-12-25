/** What the panel's words and its palette do */
import { dsy } from "../kernel/api";
import type { DebugEvent, RuntimeSnapshot } from "../kernel/types";
import { agentSummary, copyText, eventsText } from "./copy";
import { formatEventForCopy, pruneEvent } from "./depth";
import { counted } from "./format";
import { later } from "./later";
import type { PanelModel } from "./model";
import { readPrefs, storageKey } from "./prefs";
import type { DebugsyModuleNavStyle, DebugsyPanelEdge, DebugsyTheme, PanelCopyFormatter } from "./types";
import type { LogState } from "./use-log";

// =============================================================================
// The panel's own shape
// =============================================================================

export function setTheme(model: PanelModel, theme: DebugsyTheme): void {
  if (theme === model.get().theme) return;
  model.set({ theme });
  model.props().onThemeChange?.(theme);
}

/** Adds to what's kept: a choice never made stays the app's default. An open pane stands beside a word that moves. */
export function reshape(model: PanelModel, patch: { readonly moduleNav?: DebugsyModuleNavStyle; readonly edge?: DebugsyPanelEdge }): void {
  const key = storageKey();
  try {
    if (key) localStorage.setItem(key, JSON.stringify({ ...readPrefs(), ...patch }));
  } catch {
    // full or forbidden: the choice lasts as long as the panel
  }
  model.set({ ...patch, openModule: null });
}

// =============================================================================
// The log
// =============================================================================

const STOPPED = "Nothing logged: logging is stopped";

export function mark(model: PanelModel): void {
  const { nextSeq } = dsy.getSnapshot();
  const { markId } = dsy.mark(`Mark ${new Date().toLocaleTimeString()}`);
  if (dsy.getSnapshot().nextSeq === nextSeq) return model.note(STOPPED, { tone: "warn" });
  model.note(`Added ${markId}`, { tone: "ok" });
}

export function togglePause(model: PanelModel, { isPaused, scroll, resume }: LogState): void {
  if (isPaused) {
    resume();
    return model.note("Log rendering resumed", { tone: "ok" });
  }
  const live = dsy.getSnapshot();
  // Scrolled away, it is that snapshot which stays
  model.set({ frozen: scroll.snapshot ?? live, live });
  model.note("Log rendering paused", { tone: "warn" });
}

/** Logs how the page is doing. What measures it comes with the views of groups and health. */
export function captureHealth(model: PanelModel, { isPaused, scroll }: LogState): void {
  later(model, () => import("./plugins/groups"), ({ logHealth }) => {
    const { nextSeq } = dsy.getSnapshot();
    logHealth();
    const live = dsy.getSnapshot();
    if (live.nextSeq === nextSeq) return model.note(live.stopped ? STOPPED : "Nothing logged: system:health is off", { tone: "warn" });
    // Whoever reads what Health does stays there
    model.set({ live, ...(!isPaused && model.get().tab !== "help" && { tab: "stream" }) });
    // At the newest line, where the snapshot is, and going on from there. Paused by hand, the view stays as it is.
    if (!isPaused) scroll.returnToFollowing();
    model.note(isPaused ? "Health snapshot logged. Resume to see it." : "Health snapshot logged", { tone: "ok" });
  });
}

// =============================================================================
// Copying
// =============================================================================

/** Whether the browser let it. Says so in the readout, unless `what` is null. */
export async function copy(model: PanelModel, text: string, what: string | null): Promise<boolean> {
  const done = await copyText(text);
  if (!done) model.note("The browser didn't allow copying", { tone: "warn" });
  else if (what !== null) model.note(`Copied ${what}`, { tone: "ok" });
  return done;
}

/** Those of the plugins that have been fetched, by an id of their own */
export const copyFormatters = (model: PanelModel): readonly PanelCopyFormatter[] =>
  Object.entries(model.get().loaded).flatMap(([plugin, { copyFormatters: own = [] }]) => own.map((each) => ({ ...each, id: `${plugin}/${each.id}` })));

/** In a format, or the one that is chosen, and down to the depth that is. A plugin's formatter is the app's code, and may fail. */
export async function copyEvents(model: PanelModel, events: readonly DebugEvent[], snapshot: RuntimeSnapshot, format?: string): Promise<boolean> {
  const { depth, copyFormat } = model.get();
  const wanted = format ?? copyFormat;
  const pruned = events.map((event) => pruneEvent(event, depth));
  const own = copyFormatters(model).find(({ id }) => id === wanted);
  let text: string;
  try {
    text = own ? own.format(pruned, snapshot) : eventsText(pruned, wanted, Infinity);
  } catch {
    model.note(`${own?.label} failed`, { tone: "warn" });
    return false;
  }
  return copy(model, text, null);
}

export function copyAll(model: PanelModel, { events, shown }: LogState, format?: string): void {
  void copyEvents(model, events, shown, format).then((done) => {
    if (done) model.note(`Copied all ${counted(events.length, "log")}`, { tone: "ok", progress: 100 });
  });
}

export const copyEvent = (model: PanelModel, event: DebugEvent): Promise<boolean> => {
  const { depth } = model.get();
  return copy(model, formatEventForCopy(event, depth), `event ${event.seq} (depth: ${depth})`);
};

export const copyBrief = (model: PanelModel, { shown, events }: LogState): void =>
  void copy(model, agentSummary(shown.events, events), "a summary for the agent");

export const saveTrace = (model: PanelModel): void =>
  later(model, () => import("./plugins/replay"), ({ downloadTrace }) => model.note(`Saved ${downloadTrace()}`, { tone: "ok" }));
