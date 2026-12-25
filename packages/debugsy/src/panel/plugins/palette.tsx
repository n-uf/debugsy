/** Everything the panel can do, by name, with the commands of every plugin. */
import { type ReactElement, useMemo } from "react";
import { THEME_NAMES } from "../../ui-dom/themes";
import { type CommandItem, CommandPalette } from "../../ui-react/command-palette";
import { captureHealth, copyAll, copyBrief, copyFormatters, mark, reshape, saveTrace, setTheme, togglePause } from "../actions";
import { titled } from "../format";
import { useModel, useView } from "../hooks";
import type { PanelModel, PanelView } from "../model";
import { PANEL_EDGES } from "../prefs";
import { type LogState, useLogState, usePluginContext } from "../use-log";

/** Each is known by its label */
type Own = readonly [label: string, run: () => void, keywords?: string, shortcut?: string];

function ownCommands(model: PanelModel, view: PanelView, log: LogState): Readonly<Record<string, readonly Own[]>> {
  const { plugins, mode, edge, theme, timeline, replay } = view;
  /** In the full view, whatever is on screen now */
  const show = (patch: Parameters<PanelModel["set"]>[0]) => (): void => {
    model.set(patch);
    model.setMode("full");
  };
  return {
    "Go to": [
      ["Stream", show({ tab: "stream" }), "log list"],
      ...plugins.flatMap(({ tabs = [] }) => tabs.map(({ id, label }): Own => [label, show({ tab: id })])),
      ["Find in the log", show({ tab: "stream", wantsFind: true }), "filter search", "/"],
      ["Settings", show({ drawer: "settings" })],
      ["Help", show({ tab: "help" })],
      ...(process.env.NODE_ENV === "production"
        ? []
        : [["Agent details", show({ drawer: "agent" }), "pair kill mcp"], ["Pick an element", show({ picking: true }), "inspect react component"]] as const),
    ],
    Log: [
      ["Copy the visible log", () => copyAll(model, log)],
      ...copyFormatters(model).map(({ id, label }): Own => [`Copy as ${label}`, () => copyAll(model, log, id)]),
      ["Copy a brief for an agent", () => copyBrief(model, log), "markdown"],
      ["Save a trace file", () => saveTrace(model), "export download json"],
      ["Clear the log", log.clear, "empty"],
      // These work on the app's log, which a trace file on screen keeps out of sight
      ...(replay
        ? []
        : ([
            [log.isPaused ? "Resume" : "Pause", () => togglePause(model, log)],
            ["Put a mark", () => mark(model)],
            ["Log the page's health", () => captureHealth(model, log), "memory"],
          ] as const)),
    ],
    Panel: [
      [timeline ? "Show the log as a list" : "Show the log on a timeline", show({ tab: "stream", timeline: !timeline })],
      mode === "full" ? ["Fold to the tray", () => model.setMode("tray")] : ["Open the full log", show({})],
      ["Close the panel", () => model.setMode("none"), "hide"],
      ...PANEL_EDGES.filter((each) => each !== edge).map((each): Own => [`Dock to the ${each}`, () => reshape(model, { edge: each })]),
      ...THEME_NAMES.filter((each) => each !== theme).map((each): Own => [`${titled(each)} theme`, () => setTheme(model, each), "colours"]),
    ],
  };
}

function Palette(): ReactElement {
  const model = useModel();
  const ctx = usePluginContext();
  const log = useLogState();
  const view = useView();
  const { palette, plugins } = view;
  const items = useMemo(
    (): readonly CommandItem[] => [
      ...Object.entries(ownCommands(model, view, log)).flatMap(([group, own]) =>
        own.map(([label, run, keywords, shortcut], i) => ({ id: `${group} ${i}`, label, group, run, keywords: keywords?.split(" "), shortcut })),
      ),
      ...plugins.flatMap(({ id, commands = [] }) => commands.map((command) => ({ ...command, id: `${id}/${command.id}`, run: () => command.run(ctx) }))),
    ],
    [model, view, log, plugins, ctx],
  );
  return (
    <CommandPalette
      host={model.host}
      items={items}
      open={palette}
      // The shell hears the key, so that it can fetch all of this
      shortcut={false}
      onOpenChange={(open) => model.set({ palette: open })}
    />
  );
}

export const views = { palette: Palette };
